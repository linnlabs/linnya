import { mkdtemp, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';

import { afterEach, describe, expect, it } from 'vitest';

import { createAppServerRpcPeer } from '../../../app-server-rpc';
import {
  createBackendRendererRequestRegistry,
  createBackendRendererRequestRpcGateway,
  createBackendRendererRequestRpcHandlers,
} from '..';

const OPERATION_ID = '018f47a8-7f3c-4cc7-8b8c-aea6ce8f4d20';
const TOKEN = '0'.repeat(32);

describe('Backend Renderer request RPC', () => {
  let temporaryRoot: string | undefined;

  afterEach(async () => {
    if (temporaryRoot) await rm(temporaryRoot, { recursive: true, force: true });
    temporaryRoot = undefined;
  });

  it('窗口重载释放旧上下文，新窗口与其他会话保持独立', async () => {
    temporaryRoot = await mkdtemp(path.join(os.tmpdir(), 'linnya-renderer-session-'));
    const closed: string[] = [];
    const seen = new Set<AbortSignal>();
    const pair = createPair(temporaryRoot, registry => {
      registry.handleWithContext('plugin:invoke', (context, payload) => {
        if (!context?.sessionSignal) throw new Error('Renderer context required');
        if (!seen.has(context.sessionSignal)) {
          seen.add(context.sessionSignal);
          context.sessionSignal.addEventListener('abort', () => closed.push(context.rendererSessionId));
        }
        return { session: context.rendererSessionId, payload };
      });
    });
    const first = '018f47a8-7f3c-4cc7-8b8c-aea6ce8f4d21';
    const second = '018f47a8-7f3c-4cc7-8b8c-aea6ce8f4d22';
    try {
      await expect(pair.gateway.invoke('plugin:invoke', [{ rendererSessionId: second }], { rendererSessionId: first }))
        .resolves.toEqual({ session: first, payload: { rendererSessionId: second } });
      await pair.gateway.invoke('plugin:invoke', [], { rendererSessionId: first });
      await pair.gateway.invoke('plugin:invoke', [], { rendererSessionId: second });
      expect(seen.size).toBe(2);
      await pair.gateway.releaseRendererSession(first);
      await pair.gateway.releaseRendererSession(first);
      expect(closed).toEqual([first]);
      await expect(pair.gateway.invoke('plugin:invoke', [], { rendererSessionId: second })).resolves.toMatchObject({ session: second });
      await pair.gateway.releaseRendererSession(second);
      expect(closed).toEqual([first, second]);
    } finally { pair.dispose(); }
  });

  it('单次请求超时中止插件操作，同一会话仍可继续发送请求', async () => {
    temporaryRoot = await mkdtemp(path.join(os.tmpdir(), 'linnya-renderer-request-abort-'));
    let noteAborted: (() => void) | undefined;
    const aborted = new Promise<void>(resolve => { noteAborted = resolve; });
    const pair = createPair(temporaryRoot, registry => {
      registry.handleWithContext('plugin:invoke', (context, mode) => {
        if (!context?.sessionSignal) throw new Error('Renderer context required');
        if (mode !== 'wait') return { sessionAborted: context.sessionSignal.aborted };
        return new Promise<void>(resolve => {
          context.signal.addEventListener('abort', () => { noteAborted?.(); resolve(); }, { once: true });
        });
      });
    });
    const rendererSessionId = '018f47a8-7f3c-4cc7-8b8c-aea6ce8f4d21';
    try {
      await expect(pair.gateway.invoke('plugin:invoke', ['wait'], { rendererSessionId, timeoutMs: 100 }))
        .rejects.toThrow();
      await aborted;
      await expect(pair.gateway.invoke('plugin:invoke', [], { rendererSessionId }))
        .resolves.toEqual({ sessionAborted: false });
    } finally { pair.dispose(); }
  });

  it('通过真实双向 RPC 保持 channel allowlist、参数顺序与 undefined', async () => {
    temporaryRoot = await mkdtemp(path.join(os.tmpdir(), 'linnya-renderer-rpc-'));
    const pair = createPair(temporaryRoot, registry => {
      registry.handle('workspace:update-project', (id, name, description) => ({
        id,
        name,
        description,
      }));
    });

    await expect(pair.gateway.listChannels()).resolves.toEqual(['workspace:update-project']);
    await expect(
      pair.gateway.invoke('workspace:update-project', ['project-1', '新名称', undefined])
    ).resolves.toEqual({
      id: 'project-1',
      name: '新名称',
      description: undefined,
    });
    expect(await readdir(temporaryRoot)).toEqual([]);
    pair.dispose();
  });

  it('纯 JSON 的大对象走一次外部 JSON 传输，保留用户 kind 字段并清理 mailbox', async () => {
    temporaryRoot = await mkdtemp(path.join(os.tmpdir(), 'linnya-renderer-json-'));
    const payload = { kind: 'json', value: Array.from({ length: 12_000 }, (_, index) => ({
      id: `item-${index}`, text: '内容'.repeat(20), geometry: { x: index, y: 0, w: 1, h: 1 },
    })) };
    const pair = createPair(temporaryRoot, registry => { registry.handle('document:read', () => payload); });
    try {
      await expect(pair.gateway.invoke('document:read', [])).resolves.toEqual(payload);
      expect(await readdir(temporaryRoot)).toEqual([]);
    } finally { pair.dispose(); }
  });

  it('50 MiB Slides 模板走外部二进制 mailbox，RPC frame 保持有界并清理精确目录', async () => {
    temporaryRoot = await mkdtemp(path.join(os.tmpdir(), 'linnya-renderer-mailbox-'));
    const pair = createPair(temporaryRoot, registry => {
      registry.handle('plugin:invoke', request => {
        if (typeof request !== 'object' || request === null)
          throw new Error('request payload missing');
        const payload = Reflect.get(request, 'payload');
        if (typeof payload !== 'object' || payload === null)
          throw new Error('plugin payload missing');
        const bytes = Reflect.get(payload, 'buffer');
        if (!(bytes instanceof Uint8Array)) throw new Error('binary payload missing');
        return {
          byteLength: bytes.byteLength,
          prefix: Uint8Array.from(bytes.subarray(0, 4)),
        };
      });
    });
    const bytes = new Uint8Array(50 * 1024 * 1024);
    bytes.set([1, 2, 3, 4]);

    await expect(
      pair.gateway.invoke('plugin:invoke', [
        {
          pluginId: 'slides',
          channel: 'slides:template-import',
          payload: { buffer: bytes },
        },
      ])
    ).resolves.toEqual({
      byteLength: 50 * 1024 * 1024,
      prefix: Uint8Array.from([1, 2, 3, 4]),
    });
    expect(await readdir(temporaryRoot)).toEqual([]);
    pair.dispose();
  }, 20_000);
});

function createPair(
  mailboxRoot: string,
  register: (registry: ReturnType<typeof createBackendRendererRequestRegistry>) => void
) {
  const registry = createBackendRendererRequestRegistry();
  register(registry);
  const desktopToBackend = new PassThrough();
  const backendToDesktop = new PassThrough();
  const backendPeer = createAppServerRpcPeer({
    input: desktopToBackend,
    output: backendToDesktop,
    handlers: createBackendRendererRequestRpcHandlers({ registry, mailboxRoot }),
  });
  const desktopPeer = createAppServerRpcPeer({
    input: backendToDesktop,
    output: desktopToBackend,
    handlers: new Map(),
  });
  const gateway = createBackendRendererRequestRpcGateway({
    rpc: desktopPeer,
    mailboxRoot,
    createOperationId: () => OPERATION_ID,
    createToken: () => TOKEN,
  });
  return {
    gateway,
    dispose() {
      desktopPeer.dispose();
      backendPeer.dispose();
      desktopToBackend.destroy();
      backendToDesktop.destroy();
    },
  };
}

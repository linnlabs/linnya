import { createExportArtifactTargetRegistry } from '../../../../../features/system/export/orchestration/exportArtifactTargetRuntime';
import type { ExportArtifactCommitPort } from '../../../../../features/system/export/definitions/exportArtifactCommitPort';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { createAppServerRpcPeer } from '../../../app-server-rpc';
import { createDesktopCapabilityMailboxRpcClient } from '../../../desktop-capabilities';
import { createExportArtifactCommitRpcClient } from '../orchestration/createExportArtifactCommitRpcClient';
import { createExportArtifactCommitRpcHandlers } from '../orchestration/createExportArtifactCommitRpcHandlers';

const temporaryRoots: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryRoots.splice(0).map(root =>
      rm(root, {
        recursive: true,
        force: true,
      })
    )
  );
});

describe('Export artifact commit RPC', () => {
  it('streams into an authorized file and preserves the previous contents when a later export is cancelled', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'linnya-export-stream-'));
    temporaryRoots.push(root);
    const mailboxRoot = path.join(root, 'mailbox');
    const file = path.join(root, 'data.csv');
    await writeFile(file, '原内容');
    const registry = createExportArtifactTargetRegistry();
    const pair = createPeerPair({
      mailboxRoot,
      commit: registry.commit,
      commitStream: registry.commitStream,
    });
    const client = createExportArtifactCommitRpcClient(
      createDesktopCapabilityMailboxRpcClient({ rpc: pair.backend, mailboxRoot }),
      mailboxRoot
    );
    const format = { pluginId: 'base', extension: 'csv', mediaType: 'text/csv' };
    const authorize = () =>
      registry.authorize(
        {
          ...format,
          suggestedFileName: 'data.csv',
          labels: { title: '保存', buttonLabel: '保存', filterName: 'CSV' },
        },
        file
      ).token;
    const part = Buffer.alloc(150_000, 97);
    try {
      async function* content() {
        yield part;
        yield Buffer.from('最后一行');
      }
      const saved = await client.commitStream({
        ...format,
        targetToken: authorize(),
        chunks: content(),
      });
      const expected = Buffer.concat([part, Buffer.from('最后一行')]);
      expect(saved).toEqual({ fileName: 'data.csv', byteLength: expected.length });
      expect(await readFile(file)).toEqual(expected);
      const controller = new AbortController();
      async function* interrupted() {
        yield part;
        controller.abort();
        yield part;
      }
      await expect(
        client.commitStream({
          ...format,
          targetToken: authorize(),
          chunks: interrupted(),
          signal: controller.signal,
        })
      ).rejects.toThrow();
      expect(await readFile(file)).toEqual(expected);
      expect(await readdir(mailboxRoot)).toEqual([]);
    } finally {
      pair.dispose();
    }
  });

  it('通过 mailbox 提交大型二进制且 RPC 不暴露真实文件路径', async () => {
    const mailboxRoot = await mkdtemp(path.join(os.tmpdir(), 'linnya-export-commit-rpc-'));
    temporaryRoots.push(mailboxRoot);
    const commit = vi.fn(async () => ({ fileName: 'deck.pptx', byteLength: 2_000_000 }));
    const pair = createPeerPair({ mailboxRoot, commit });
    const client = createExportArtifactCommitRpcClient(
      createDesktopCapabilityMailboxRpcClient({
        rpc: pair.backend,
        mailboxRoot,
      }),
      mailboxRoot
    );
    const bytes = new Uint8Array(2_000_000).fill(7);

    await expect(
      client.commit({
        pluginId: 'slides',
        targetToken: 'opaque-target-token',
        extension: 'pptx',
        mediaType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        bytes,
      })
    ).resolves.toEqual({ fileName: 'deck.pptx', byteLength: bytes.byteLength });
    expect(commit).toHaveBeenCalledWith(
      expect.objectContaining({
        pluginId: 'slides',
        targetToken: 'opaque-target-token',
        bytes,
      })
    );

    pair.dispose();
  }, 30_000);
});

function createPeerPair(input: {
  readonly mailboxRoot: string;
  readonly commitStream?: ExportArtifactCommitPort['commitStream'];
  readonly commit: (request: {
    readonly pluginId: string;
    readonly targetToken: string;
    readonly extension: string;
    readonly mediaType: string;
    readonly bytes: Uint8Array;
  }) => Promise<{ readonly fileName: string; readonly byteLength: number }>;
}) {
  const desktopToBackend = new PassThrough();
  const backendToDesktop = new PassThrough();
  const desktop = createAppServerRpcPeer({
    input: backendToDesktop,
    output: desktopToBackend,
    handlers: createExportArtifactCommitRpcHandlers({
      mailboxRoot: input.mailboxRoot,
      port: {
        commit: input.commit,
        commitStream:
          input.commitStream ??
          (() => {
            throw new Error('未配置分块提交');
          }),
      },
    }),
  });
  const backend = createAppServerRpcPeer({
    input: desktopToBackend,
    output: backendToDesktop,
    handlers: new Map(),
  });
  return {
    backend,
    dispose() {
      desktop.dispose();
      backend.dispose();
      desktopToBackend.destroy();
      backendToDesktop.destroy();
    },
  };
}

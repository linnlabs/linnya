import { createServer, type Server } from 'node:http';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ipcRenderer } from 'electron';
import Database from 'better-sqlite3';
import express from 'express';
import sharp from 'sharp';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ConversationFileLocatorSchema } from '@app/schemas';
import { createNodePhysicalFileReader } from 'src/app-hosts/linnya/adapters/file-read';
import { createConversationFileLinkRuntime } from 'src/app-hosts/linnya/application/file-link';
import { deriveConversationWorkDirectoryIdentity } from 'src/domains/conversation-files';
import { createConversationFileImageRouter } from '../../routes/conversationFileImageRouter';
import { buildMediaUrlPreloadApi } from '../../preload/modules/media-url';
import { handleMediaProtocolRequest } from '../mediaProtocol';

// 只替换 Electron 的网络适配器；地址构造、协议、鉴权、HTTP、对话准入和图片校验都完整执行。
vi.mock('electron', () => ({ net: { fetch: (...args: Parameters<typeof fetch>) => fetch(...args) }, protocol: {}, ipcRenderer: {} }));

const MAX_PIXELS = 10_000;
let root: string;
let db: Database.Database;
let server: Server;
let backend: { apiPort: number; rendererSessionToken: string };
let logged: string;

beforeEach(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'linnya-conversation-image-')));
  await fs.mkdir(path.join(root, 'conversation-a', '图'), { recursive: true });
  await fs.mkdir(path.join(root, 'conversation-b'));
  db = new Database(':memory:');
  db.exec('CREATE TABLE conversations (conversation_id TEXT PRIMARY KEY, project_id TEXT)');
  const runtime = createConversationFileLinkRuntime({
    db,
    conversationWorkDirectoryAdmission: {
      withAdmission: async (input, admitted) => admitted({
        identity: deriveConversationWorkDirectoryIdentity(String(input.conversationId)),
        absolutePath: path.join(root, String(input.conversationId)),
        status: 'existing',
      }),
    },
    physicalFileReader: createNodePhysicalFileReader(),
    maxImagePixels: MAX_PIXELS,
  });
  const app = express();
  app.use((req, res, next) => {
    if (req.headers['x-api-token'] !== 'test-renderer-token') { res.sendStatus(401); return; }
    next();
  });
  app.use('/api/v1/conversation', createConversationFileImageRouter(runtime));
  server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing test server address');
  backend = { apiPort: address.port, rendererSessionToken: 'test-renderer-token' };
  logged = '';
  // 诊断日志写到标准错误；用它确认失败日志里没有文件名和路径。
  vi.spyOn(process.stderr, 'write').mockImplementation(chunk => { logged += String(chunk); return true; });
});

afterEach(async () => {
  vi.restoreAllMocks();
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  db.close();
  await fs.rm(root, { recursive: true, force: true });
});

const png = (width: number, height: number) => (
  sharp({ create: { width, height, channels: 3, background: 'green' } }).png().toBuffer()
);
const imageUrl = (conversationId: string, locator: string) => {
  // 用 preload 真正的构造函数，保证两端对地址的理解一致。
  return buildMediaUrlPreloadApi(ipcRenderer).buildConversationImageUrl({
    conversation_id: conversationId,
    locator: ConversationFileLocatorSchema.parse(locator),
  });
};
const rawUrl = (request: unknown) => (
  `media://load/conversation-image/${Buffer.from(JSON.stringify(request)).toString('base64url')}`
);
const load = (url: string, target = backend) => handleMediaProtocolRequest({ url, headers: new Headers() }, target);

it('显示所属对话目录里的图片，同名覆盖后读到新内容', async () => {
  const file = path.join(root, 'conversation-a', '图', '走势 #1.png');
  const first = await png(12, 8);
  await fs.writeFile(file, first);
  const url = imageUrl('conversation-a', 'conversation:/图/走势 #1.png');
  expect(Buffer.from(url.slice(url.lastIndexOf('/') + 1), 'base64url').toString()).not.toContain(root);

  const loaded = await load(url);
  expect(loaded.status).toBe(200);
  expect(loaded.headers.get('content-type')).toBe('image/png');
  expect(loaded.headers.get('x-content-type-options')).toBe('nosniff');
  expect(Buffer.from(await loaded.arrayBuffer())).toEqual(first);

  const second = await png(20, 10);
  await fs.writeFile(file, second);
  expect(Buffer.from(await (await load(url)).arrayBuffer())).toEqual(second);
});

it('别的对话、越界、编码分隔符、符号链接、非图片、坏图和超限都读不到，且不说明原因', async () => {
  const a = path.join(root, 'conversation-a');
  const b = path.join(root, 'conversation-b');
  await fs.writeFile(path.join(b, 'secret.png'), await png(4, 4));
  await fs.symlink(path.join(b, 'secret.png'), path.join(a, 'link.png'));
  await fs.symlink(b, path.join(a, 'other'));
  await fs.writeFile(path.join(a, 'notes.png'), '不是图片');
  await fs.writeFile(path.join(a, 'cut.png'), (await png(90, 90)).subarray(0, 60));
  await fs.writeFile(path.join(a, 'huge.png'), await png(200, 200));
  await fs.writeFile(path.join(a, 'heavy.png'), Buffer.concat([await png(4, 4), Buffer.alloc(10 * 1024 * 1024)]));

  for (const locator of [
    'secret.png', '..%2Fconversation-b%2Fsecret.png', 'link.png', 'other/secret.png',
    'notes.png', 'cut.png', 'huge.png', 'heavy.png',
  ]) {
    const response = await load(imageUrl('conversation-a', `conversation:/${locator}`));
    expect({ locator, status: response.status, body: await response.text() })
      .toEqual({ locator, status: 404, body: '' });
  }
  for (const request of [
    { conversation_id: 'conversation-a', locator: 'conversation:/../conversation-b/secret.png' },
    { conversation_id: 'conversation-a', locator: `file://${b}/secret.png` },
    { conversation_id: 'conversation-a', locator: path.join(b, 'secret.png') },
    { conversation_id: 'conversation-a', locator: 'conversation:/secret.png', root: b },
    { locator: 'conversation:/secret.png' },
  ]) {
    const response = await load(rawUrl(request));
    expect({ status: response.status, body: await response.text() }).toEqual({ status: 400, body: '' });
  }
  expect((await load('media://load/conversation-image/!')).status).toBe(400);
  expect(logged).not.toMatch(/secret|conversation-b|\.png/u);
});

it('没有当前实例令牌的请求被拒绝，后端不在时只报告读取失败', async () => {
  await fs.writeFile(path.join(root, 'conversation-a', '图.png'), await png(4, 4));
  const url = imageUrl('conversation-a', 'conversation:/图.png');
  const unauthorized = await load(url, { ...backend, rendererSessionToken: 'wrong' });
  expect(unauthorized.status).toBe(401);
  await unauthorized.text();

  const offline = await load(url, { ...backend, apiPort: 1 });
  expect(offline.status).toBe(502);
  expect(await offline.text()).toBe('image backend unavailable');
  expect(logged).toContain('图片后端请求失败');
  expect(logged).not.toContain('图.png');
});

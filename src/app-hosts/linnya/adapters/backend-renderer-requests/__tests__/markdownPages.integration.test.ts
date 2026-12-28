import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isRecord } from '@linnya/foundation';
import { MarkdownRevisionSnapshotSchema } from '@app/schemas';
import { expect, it, onTestFinished, vi } from 'vitest';
import { createMarkdownDocumentStore } from 'src/app-hosts/linnya/application/markdown-image-assets';
import { createProjectLifecycle } from 'src/domains/projects';
import { registerMarkdownDocumentHandlers } from 'src/electron-main/ipc/handlers/workspace/documents/markdown_document/document-ipc';
import { DatabaseService } from 'src/electron-main/services/database';
import { WorkspaceService } from 'src/electron-main/services/workspace/workspace';
import {
  clearWorkspaceMutationPublisherForTesting,
  installWorkspaceMutationPublisher,
} from 'src/features/workspace/orchestration/workspaceMutationPublisherRegistry';
import { encodeBackendRendererRequestValue } from '..';
import { createPair } from './rendererRpcPair';

const paragraph = (id: number, text: string) => ({
  type: 'rootBlock', attrs: { id: `root-${id}` },
  content: [{ type: 'baseBlock', attrs: { id: `p-${id}`, blockType: 'base' }, content: [{ type: 'text', text }] }],
});

it('万段正文通过真实 mailbox 读写、接受修订并重开，多块原位保存同成同败', async () => {
  const databaseService = new DatabaseService(':memory:');
  databaseService.initialize();
  const db = databaseService.getDb();
  const projectId = createProjectLifecycle(db).create({ name: '笔记' });
  const documentId = new WorkspaceService(db).createDocument(projectId, '长文', null);
  const store = createMarkdownDocumentStore(db);
  store.createDocument(documentId, {
    type: 'doc', content: Array.from({ length: 10_000 }, (_, i) => paragraph(i, `记录 ${i}`)),
  });
  const notify = vi.fn();
  installWorkspaceMutationPublisher(notify);
  const root = await mkdtemp(path.join(os.tmpdir(), 'markdown-rpc-'));
  let damage: 'request' | 'response' | 'version' | 'missing' | undefined;
  const pair = createPair(root, registry => {
    registerMarkdownDocumentHandlers({ getServices: () => ({ databaseService }) }, registry);
  }, async (side, directory) => {
    if (side === 'response' && damage === 'version') {
      const header = path.join(directory, 'response-0001.json');
      const body = await readFile(header, 'utf8');
      expect(body).toContain('"versionNumber":2');
      await writeFile(header, body.replace('"versionNumber":2', '"versionNumber":3'));
      return;
    }
    if (side === 'request' && damage === 'missing') {
      await rm(path.join(directory, 'request-0003.json'));
      return;
    }
    if (damage !== side) return;
    // 同长度且语法合法的第二页错误，不能让第一页或修改后的文字进入编辑器与数据库。
    const file = path.join(directory, `${side}-0003.json`);
    const body = await readFile(file, 'utf8');
    expect(body).toContain('记录 1200');
    await writeFile(file, body.replace('记录 1200', '记录 1201'));
  });
  onTestFinished(async () => {
    pair.dispose();
    clearWorkspaceMutationPublisherForTesting();
    databaseService.close();
    await rm(root, { recursive: true, force: true });
  });
  const read = async () => {
    const result = await pair.gateway.invoke('workspace:read-document', [{ documentId, acceptJsonBytes: true }]);
    if (!isRecord(result) || !result.success) throw new Error('未能重开长文');
    if (!(result.data instanceof Uint8Array)) throw new Error('未收到长文字节快照');
    return MarkdownRevisionSnapshotSchema.parse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(result.data)));
  };
  const initial = await read();
  const doc = store.getEditorSnapshot(documentId).content;
  expect(JSON.stringify(initial.content)).toBe(JSON.stringify(doc));
  expect(() => encodeBackendRendererRequestValue(doc)).toThrow(/容量/);
  const save = (input: unknown) => pair.gateway.invoke('workspace:commit-markdown-revision', [input]);
  const replace = (rootIndex: number, text: string) => ({
    rootIndex, before: doc.content[rootIndex], after: paragraph(rootIndex, text),
  });
  const first = replace(1024, '跨页首块📚é');
  const last = replace(9998, '跨页尾块');
  const commit = (edits: unknown[]) => save({ documentId, expectedVersionNumber: initial.versionNumber, edits });
  await expect(commit([first, first])).resolves.toMatchObject({ success: false });
  await expect(commit([last, first])).resolves.toMatchObject({ success: false });
  await expect(commit([first, { ...last, before: doc.content[9999] }]))
    .resolves.toEqual({ success: true, data: { status: 'stale' } });
  await expect(commit([first, { ...last, after: paragraph(4, '错位') }])).resolves.toMatchObject({ success: false });
  expect(store.getEditorSnapshot(documentId).content).toEqual(doc);
  expect(notify).not.toHaveBeenCalled();
  await expect(commit([first, last])).resolves.toMatchObject({
    success: true, data: { status: 'saved', versionNumber: 2, roots: [first.after, last.after] },
  });
  store.setPendingRevision(documentId, 'root-4096', '保留修订', 'ai');
  const current = await read();
  await expect(save({ documentId, expectedVersionNumber: current.versionNumber, edits: [replace(1, '期间新增待审')] }))
    .resolves.toEqual({ success: true, data: { status: 'stale' } });
  expect(current.pendingRevisions).toHaveLength(1);
  const baseline = store.getEditorSnapshot(documentId).content;
  baseline.content[0] = paragraph(0, '第一段');
  baseline.content[9999] = paragraph(9999, '末段');
  const request = { documentId, expectedVersionNumber: current.versionNumber, baseline,
    expectedPending: current.pendingRevisions.map(({ id, revision }) => ({ id, revision })) };
  damage = 'missing';
  await expect(save(request)).rejects.toThrow(/ENOENT/);
  expect(await readdir(root)).toEqual([]);
  damage = 'request';
  await expect(save(request)).rejects.toThrow(/摘要/);
  expect(store.getLatestVersion(documentId)?.version_number).toBe(2);
  expect(store.getPendingRevisions(documentId)).toHaveLength(1);
  expect(notify).toHaveBeenCalledTimes(1);
  expect(await readdir(root)).toEqual([]);
  damage = 'version';
  await expect(read()).rejects.toThrow(/摘要/);
  expect(await readdir(root)).toEqual([]);
  damage = 'response';
  await expect(read()).rejects.toThrow(/摘要/);
  expect(await readdir(root)).toEqual([]);
  damage = undefined;
  const saved = await save(request);
  expect(saved).toMatchObject({ success: true, data: { versionNumber: 3, pendingRevisions: current.pendingRevisions } });
  await expect(save(request)).resolves.toMatchObject({ success: false });
  const decision = { documentId, expectedVersionNumber: 3, expectedPending: request.expectedPending,
    useStoredBaseline: true, acceptJsonBytes: true, decision: { mode: 'accept' } };
  // 版本、待审、合并结果或额外正文有任一歧义，都不能在后端直接采用库存正文。
  for (const invalid of [
    { ...decision, expectedVersionNumber: 2 },
    { ...decision, expectedPending: [] },
    { ...decision, decision: { mode: 'accept', mergedBlockIds: ['root-4096'] } },
    { ...decision, baseline },
  ]) await expect(save(invalid)).resolves.toMatchObject({ success: false });
  expect(store.getPendingRevisions(documentId)).toHaveLength(1);
  // 原位输入与整篇修订只能一起生效。前值不符、换身份或覆盖未合并的提议都要回滚。
  const title = replace(1, '本地校对');
  const suggestion = replace(4096, '提议内未合并的输入');
  for (const baselineEdits of [
    [title, { ...suggestion, before: title.before }],
    [title, { ...suggestion, after: title.after }],
    [title, suggestion],
    [title, title],
  ]) await expect(save({ ...decision, baselineEdits })).resolves.toMatchObject({ success: false });
  await expect(save({ ...decision, baselineEdits: [title],
    decision: { mode: 'accept', mergedBlockIds: ['root-4096'] } })).resolves.toMatchObject({ success: false });
  expect(store.getLatestVersion(documentId)?.version_number).toBe(3);
  expect(store.getPendingRevisions(documentId)).toHaveLength(1);
  const reply = await save({ ...decision, baselineEdits: [title] });
  if (!isRecord(reply) || !reply.success || !(reply.data instanceof Uint8Array)) throw new Error('未收到决定后的字节快照');
  const accepted = { success: true, data: MarkdownRevisionSnapshotSchema.parse(
    JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(reply.data))) };
  const reopened = await read();
  expect(reopened.versionNumber).toBe(4);
  expect(reopened.pendingRevisions).toEqual([]);
  const stored = store.getEditorSnapshot(documentId).content;
  expect(stored.content).toHaveLength(10_000);
  for (const [index, text] of [[0, '第一段'], [1, '本地校对'], [1024, '跨页首块📚é'], [4096, '保留修订'], [9998, '跨页尾块'], [9999, '末段']] as const) {
    expect(JSON.stringify(stored.content[index])).toContain(text);
  }
  expect(JSON.stringify(reopened.content)).toBe(JSON.stringify(stored));
  expect(JSON.stringify(accepted)).toBe(JSON.stringify({ success: true, data: reopened }));
  expect(JSON.stringify(await pair.gateway.invoke('workspace:read-document', [{ documentId }]))).toBe(JSON.stringify(accepted));
  expect(notify).toHaveBeenCalledTimes(3);
  expect(await readdir(root)).toEqual([]);
}, 30_000);

it('多字节文档属性与同名空数组不改变跨页快照的内容和顺序', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'markdown-bytes-'));
  const content = Array.from({ length: 2200 }, (_, index) => ({
    type: 'rootBlock', content: Array(100).fill(index),
  }));
  const note = '校对📚 "content":[]';
  const doc = { type: 'doc', attrs: { note }, content };
  const data = { content: doc, versionNumber: 2, pendingRevisions: [] };
  const pair = createPair(root, registry => {
    registry.handle('workspace:read-document', () => ({ success: true, data }));
  }, async (side, directory) => {
    if (side === 'response') expect(await readdir(directory)).toContain('response-0004.json');
  });
  onTestFinished(async () => { pair.dispose(); await rm(root, { recursive: true, force: true }); });
  for (const attrs of [{ note }, { note, content: [] }]) {
    doc.attrs = attrs;
    const reply = await pair.gateway.invoke('workspace:read-document', [{ documentId: 'doc', acceptJsonBytes: true }]);
    if (!isRecord(reply) || !reply.success || !(reply.data instanceof Uint8Array)) throw new Error('未收到字节快照');
    expect(Buffer.from(reply.data).equals(Buffer.from(JSON.stringify(data)))).toBe(true);
  }
});

it('切换会话取消分片请求时不调用保存，扩展值仍按原通道往返', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'markdown-cancel-'));
  const controller = new AbortController();
  const save = vi.fn();
  const other = { success: true, data: { content: { type: 'doc', content: [{ binary: 5n }] }, pendingRevisions: [], versionNumber: 1 } };
  const pair = createPair(root, registry => {
    registry.handle('workspace:commit-markdown-revision', save);
    registry.handle('workspace:read-document', () => other);
  }, async (side, directory) => {
    if (side === 'request' && !controller.signal.aborted) {
      expect(await readdir(directory)).toContain('request-0002.json');
      controller.abort(new Error('navigation'));
    }
  });
  onTestFinished(async () => { pair.dispose(); await rm(root, { recursive: true, force: true }); });
  const baseline = { type: 'doc', content: Array.from({ length: 2200 }, () => ({ type: 'rootBlock', content: Array(100).fill('x') })) };
  await expect(pair.gateway.invoke('workspace:commit-markdown-revision', [{
    documentId: 'doc', expectedVersionNumber: 1, expectedPending: [], baseline,
  }], { signal: controller.signal })).rejects.toThrow();
  expect(controller.signal.aborted).toBe(true);
  expect(save).not.toHaveBeenCalled();
  expect(await readdir(root)).toEqual([]);
  await expect(pair.gateway.invoke('workspace:read-document', [{ documentId: 'other' }])).resolves.toStrictEqual(other);
});

it('另一连接在读版本后提交新正文和修订时，本次快照仍只含原版本的修订', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'markdown-wal-'));
  const file = path.join(root, 'workspace.sqlite');
  const reader = new DatabaseService(file);
  const writer = new DatabaseService(file);
  onTestFinished(async () => {
    writer.close();
    reader.close();
    await rm(root, { recursive: true, force: true });
  });
  reader.initialize();
  writer.initialize();
  const db = reader.getDb();
  const projectId = createProjectLifecycle(db).create({ name: '笔记' });
  const id = new WorkspaceService(db).createDocument(projectId, '同时编辑', null);
  const store = createMarkdownDocumentStore(db);
  const other = createMarkdownDocumentStore(writer.getDb());
  store.createDocument(id, { type: 'doc', content: [paragraph(0, '原文')] });
  const before = store.getEditorSnapshot(id);
  const latest = store.getLatestVersion.bind(store);
  vi.spyOn(store, 'getLatestVersion').mockImplementationOnce(documentId => {
    const version = latest(documentId);
    other.runInTransaction(() => {
      other.updateDocument(id, { type: 'doc', content: [paragraph(1, '新正文')] });
      other.setPendingRevision(id, 'root-1', '新修订', 'ai');
    });
    return version;
  });
  expect(store.getEditorSnapshot(id)).toEqual(before);
  expect(store.getEditorSnapshot(id)).toMatchObject({ versionNumber: 2, pendings: [{ target_block_id: 'root-1' }] });
});

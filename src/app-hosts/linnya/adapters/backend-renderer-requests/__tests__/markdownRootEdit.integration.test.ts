import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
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
import {
  BACKEND_RENDERER_REQUEST_MAILBOX_CONTENT_MAX_BYTES,
  checkMarkdownSnapshot,
  createBackendRendererRequestRegistry,
} from '..';
import { transferWorkspaceNode } from 'src/features/workspace/node-transfer/orchestration/transferWorkspaceNode';
import { createPair } from './rendererRpcPair';

// 缩小真实传输预算，避免每次回归都要在 SQLite 和 JS 堆中构建 80 MiB 正文。
vi.mock(import('../definitions/backendRendererRequestRpc'), async original => ({
  ...await original(), BACKEND_RENDERER_REQUEST_MAILBOX_CONTENT_MAX_BYTES: 1024 * 1024,
}));

it('原位编辑遇回收、跨项目移动或容量超限时回滚，恰好达到上限时能重新打开', async () => {
  const databaseService = new DatabaseService(':memory:');
  onTestFinished(() => { clearWorkspaceMutationPublisherForTesting(); databaseService.close(); });
  databaseService.initialize();
  const db = databaseService.getDb();
  const projectId = createProjectLifecycle(db).create({ name: '笔记' });
  const documentId = new WorkspaceService(db).createDocument(projectId, '长文', null);
  const store = createMarkdownDocumentStore(db);
  const paragraph = (id: number, text: string) => ({
    type: 'rootBlock', attrs: { id: `root-${id}` },
    content: [{ type: 'baseBlock', attrs: { id: `p-${id}`, blockType: 'base' }, content: [{ type: 'text', text }] }],
  });
  store.createDocument(documentId, {
    type: 'doc', content: Array.from({ length: 1500 }, (_, i) => paragraph(i, 'a')),
  });
  const notify = vi.fn();
  installWorkspaceMutationPublisher(notify);
  const registry = createBackendRendererRequestRegistry();
  registerMarkdownDocumentHandlers({ getServices: () => ({ databaseService }) }, registry);
  const read = () => registry.invoke('workspace:read-document', [{ documentId, acceptJsonBytes: true }]);
  const initial = store.getEditorSnapshot(documentId);
  const original = Buffer.from(JSON.stringify({ content: initial.content, pendingRevisions: [], versionNumber: initial.versionNumber }));
  const room = BACKEND_RENDERER_REQUEST_MAILBOX_CONTENT_MAX_BYTES - original.length;
  const text = 'a' + '文'.repeat(Math.floor(room / 3)) + 'x'.repeat(room % 3);
  const save = (next: string) => registry.invoke('workspace:commit-markdown-revision', [{
    documentId, expectedVersionNumber: initial.versionNumber,
    edits: [{ rootIndex: 1, before: initial.content.content[1], after: paragraph(1, next) }],
  }]);

  // 用户在长文准备期间把它移入回收站。晚到的保存必须回滚，不得发出文档更新。
  const leaving = save('切换时编辑');
  db.prepare('UPDATE workspace_nodes SET deleted_at = ? WHERE id = ?').run(Date.now(), documentId);
  await expect(leaving).resolves.toMatchObject({ success: false });
  expect(store.getLatestVersion(documentId)?.version_number).toBe(initial.versionNumber);
  expect(notify).not.toHaveBeenCalled();
  db.prepare('UPDATE workspace_nodes SET deleted_at = NULL WHERE id = ?').run(documentId);

  // 跨项目移动保留节点和正文版本，不能把晚到的写入记在原项目。
  const targetProjectId = createProjectLifecycle(db).create({ name: '其他项目' });
  const moving = save('移动时编辑');
  transferWorkspaceNode({ db, nodeId: documentId, targetProjectId });
  await expect(moving).resolves.toMatchObject({ success: false });
  expect(store.getLatestVersion(documentId)?.version_number).toBe(initial.versionNumber);
  expect(notify).not.toHaveBeenCalled();
  transferWorkspaceNode({ db, nodeId: documentId, targetProjectId: projectId });

  await expect(save(text + 'x')).resolves.toMatchObject({ success: false, error: expect.stringContaining('容量') });
  expect(notify).not.toHaveBeenCalled();
  expect(store.getLatestVersion(documentId)?.version_number).toBe(initial.versionNumber);
  await expect(read()).resolves.toEqual({ success: true, data: original });
  // 恰好能装下正文时，整篇保存还要容纳 success 外壳。决策失败必须一并撤销 Pending 清理。
  store.setPendingRevision(documentId, 'root-2', '保留', 'ai');
  const before = store.getEditorSnapshot(documentId);
  const baseline = { ...initial.content, content: [...initial.content.content] };
  baseline.content[1] = paragraph(1, text);
  await expect(registry.invoke('workspace:commit-markdown-revision', [{
    documentId, baseline, expectedVersionNumber: before.versionNumber,
    expectedPending: before.pendings.map(({ id, revision }) => ({ id, revision })), decision: { mode: 'reject' },
  }])).resolves.toMatchObject({ success: false, error: expect.stringContaining('容量') });
  await expect(registry.invoke('workspace:save-document', [{ documentId, content: baseline }]))
    .resolves.toMatchObject({ success: false, error: expect.stringContaining('容量') });
  expect(store.getEditorSnapshot(documentId)).toEqual(before);
  expect(notify).not.toHaveBeenCalled();
  store.clearPendingRevision(documentId, 'root-2');
  await expect(save(text)).resolves.toMatchObject({ success: true, data: { status: 'saved', versionNumber: 2 } });
  expect(notify).toHaveBeenCalledTimes(1);
  await expect(read()).resolves.toMatchObject({ success: true, data: expect.objectContaining({
    byteLength: BACKEND_RENDERER_REQUEST_MAILBOX_CONTENT_MAX_BYTES,
  }) });
});

it('分片快照以实际头和页文件合计为限，检查、传输在最后一个字节上保持一致', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'markdown-bytes-'));
  const first = { type: 'rootBlock', text: '中文' };
  // 密集的短内容先触发节点分页，保留足够字节以实测可用空间。
  const rest = Array.from({ length: 2100 }, () => ({ type: 'rootBlock', content: Array(100).fill(1) }));
  const data = { content: { type: 'doc', content: [first, ...rest] }, versionNumber: 10, pendingRevisions: [] };
  let bytes = 0;
  const pair = createPair(root, registry => {
    registry.handle('workspace:read-document', () => ({ success: true, data }));
  }, async (side, directory) => {
    if (side !== 'response') return;
    bytes = 0;
    for (const name of await readdir(directory)) {
      if (name.startsWith('response-')) bytes += (await stat(path.join(directory, name))).size;
    }
  });
  onTestFinished(async () => {
    pair.dispose();
    await rm(root, { recursive: true, force: true });
  });
  const read = () => pair.gateway.invoke('workspace:read-document', [{ documentId: 'long' }]);
  await read();
  first.text += 'x'.repeat(BACKEND_RENDERER_REQUEST_MAILBOX_CONTENT_MAX_BYTES - bytes);
  checkMarkdownSnapshot(data);
  expect(JSON.stringify(await read())).toBe(JSON.stringify({ success: true, data }));
  expect(bytes).toBe(BACKEND_RENDERER_REQUEST_MAILBOX_CONTENT_MAX_BYTES);
  first.text += 'x';
  expect(() => checkMarkdownSnapshot(data)).toThrow(/容量/);
  await expect(read()).rejects.toThrow(/容量/);
  expect(await readdir(root)).toEqual([]);
});

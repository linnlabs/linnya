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
  createBackendRendererIpcStyleRegistrar,
  createBackendRendererRequestRegistry,
} from '..';

// 缩小真实传输预算，避免每次回归都要在 SQLite 和 JS 堆中构建 80 MiB 正文。
vi.mock(import('../definitions/backendRendererRequestRpc'), async original => ({
  ...await original(), BACKEND_RENDERER_REQUEST_MAILBOX_CONTENT_MAX_BYTES: 1024 * 1024,
}));

it('单块保存超过可重开字节预算时回滚，恰好达到上限时能重新打开', async () => {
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
  registerMarkdownDocumentHandlers({ getServices: () => ({ databaseService }) }, createBackendRendererIpcStyleRegistrar(registry));
  const read = () => registry.invoke('workspace:read-document', [{ documentId, acceptJsonBytes: true }]);
  const initial = store.getEditorSnapshot(documentId);
  const original = Buffer.from(JSON.stringify({ content: initial.content, pendingRevisions: [], versionNumber: initial.versionNumber }));
  const room = BACKEND_RENDERER_REQUEST_MAILBOX_CONTENT_MAX_BYTES - original.length;
  const text = 'a' + '文'.repeat(Math.floor(room / 3)) + 'x'.repeat(room % 3);
  const save = (next: string) => registry.invoke('workspace:commit-markdown-revision', [{
    documentId, expectedVersionNumber: initial.versionNumber, rootIndex: 1,
    before: initial.content.content[1], after: paragraph(1, next),
  }]);

  await expect(save(text + 'x')).resolves.toMatchObject({ success: false, error: expect.stringContaining('容量') });
  expect(notify).not.toHaveBeenCalled();
  expect(store.getLatestVersion(documentId)?.version_number).toBe(initial.versionNumber);
  await expect(read()).resolves.toEqual({ success: true, data: original });
  await expect(save(text)).resolves.toMatchObject({ success: true, data: { status: 'saved', versionNumber: 2 } });
  expect(notify).toHaveBeenCalledTimes(1);
  await expect(read()).resolves.toMatchObject({ success: true, data: expect.objectContaining({
    byteLength: BACKEND_RENDERER_REQUEST_MAILBOX_CONTENT_MAX_BYTES,
  }) });
});

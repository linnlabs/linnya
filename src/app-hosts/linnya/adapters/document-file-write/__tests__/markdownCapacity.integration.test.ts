import { expect, it, onTestFinished, vi } from 'vitest';
import { attachCitationSourceResolver } from 'src/domains/citation';
import { MarkdownDocumentService } from 'src/domains/markdown';
import { createProjectLifecycle } from 'src/domains/projects';
import { DatabaseService } from 'src/electron-main/services/database';
import { WorkspaceService } from 'src/electron-main/services/workspace/workspace';
import { createWorkspaceDocumentFileCreateProviderResolver } from '../../document-file-create/createWorkspaceDocumentFileCreateProviderResolver';
import { createWorkspaceDocumentFileWriteProviderResolver } from '../createWorkspaceDocumentFileWriteProviderResolver';

// 用小预算覆盖正文单独能打开、与新修订合起来超限的真实写入路径。
vi.mock(import('../../backend-renderer-requests/definitions/backendRendererRequestRpc'), async original => ({
  ...await original(), BACKEND_RENDERER_REQUEST_MAILBOX_CONTENT_MAX_BYTES: 4096,
}));

it('文件新建超限时撤销目录，全文写入与局部编辑超限时保留旧版且不提交成功回执', async () => {
  const database = new DatabaseService(':memory:');
  database.initialize();
  onTestFinished(() => database.close());
  const db = database.getDb();
  const workspaceService = new WorkspaceService(db);
  const projectId = createProjectLifecycle(db).create({ name: '长文' });
  const context = { conversationId: 'capacity' };
  attachCitationSourceResolver(context, { resolveSources: async () => [], resolveSourcesByUrl: async () => [] });
  const resultCommit = { prepare: vi.fn(), commit: vi.fn() };
  const publish = vi.fn();
  const creator = createWorkspaceDocumentFileCreateProviderResolver({ db, context, workspaceService, resultCommit })('note.md');
  const writer = createWorkspaceDocumentFileWriteProviderResolver({ db, context, resultCommit, mutationPublisher: { publish } })('document');
  if (!creator || !writer?.prepareEdit) throw new Error('缺少 Markdown 文件读写入口');
  const content = '文'.repeat(800);
  await expect(creator.create({ projectId, parentPath: '/new/sub', name: 'note.md', content: content.repeat(2) }))
    .rejects.toThrow(/容量/);
  expect(workspaceService.getChildNodes(null, projectId)).toHaveLength(0);
  expect(resultCommit.commit).not.toHaveBeenCalled();
  const { documentId } = await creator.create({ projectId, parentPath: '/', name: 'note.md', content });
  const identity = { documentId, documentName: 'note.md', documentType: 'document', projectId, path: '/note.md', inode: `workspace:${documentId}` };
  const store = new MarkdownDocumentService(db);
  const before = store.getEditorSnapshot(documentId);
  const edit = await writer.prepareEdit({ identity, currentText: content });
  await expect(writer.write({ identity, operation: 'write', content: '新'.repeat(800) })).rejects.toThrow(/容量/);
  await expect(writer.write({ identity, operation: 'edit', content: `${edit.text}补充`,
    expectedSourceKey: edit.sourceKey, expectedCurrentText: content, replacedCount: 1,
  })).rejects.toThrow(/容量/);
  expect(store.getEditorSnapshot(documentId)).toEqual(before);
  expect(resultCommit.commit).toHaveBeenCalledTimes(1);
  expect(publish).not.toHaveBeenCalled();
  await expect(writer.write({ identity, operation: 'write', content: '短提议' })).resolves.toMatchObject({ changed: true });
  expect(resultCommit.commit).toHaveBeenCalledTimes(2);
  expect(publish).toHaveBeenCalledOnce();
});

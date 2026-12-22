// @vitest-environment jsdom
import { useNotificationStore } from '@/app/notification';
import { useFileStore } from '@/app/active-document';
import { Editor, type JSONContent } from '@tiptap/core';
import { createPinia, setActivePinia } from 'pinia';
import { ref } from 'vue';
import { afterEach, expect, it, vi } from 'vitest';
import type { MarkdownRevisionSnapshot } from '@app/schemas';

vi.hoisted(() => Object.defineProperty(window, 'electronAPI', { configurable: true, value: {} }));
const gateway = vi.hoisted(() => ({ read: vi.fn(), commit: vi.fn() }));
vi.mock('@/shared/ipc/workspaceGateway', () => ({ workspaceGateway: { 'read-document': gateway.read, 'commit-markdown-revision': gateway.commit } }));
vi.mock('@/shared/services/markdownService', () => ({ parseMarkdown: vi.fn(), parseMarkdownToBlocksByStreaming: vi.fn() }));
vi.mock('./markdownRuntime/parser', async () => {
  const { parseMarkdownToBlocksInNode } = await import('src/domains/markdown/features/normalization');
  return { parseMarkdownToBlockEvents: parseMarkdownToBlocksInNode };
});

import { getAllExtensions } from '../core/extensionRegistry';
import { useEditorDocumentSettingsStore } from '../features/DocumentSettings';
import { getHydratedRootBlockRuntimeHandle } from '../features/RenderVirtualization';
import { applyBlockRevisionToolbarAction } from '../features/Revision/orchestration/applyBlockRevisionToolbarAction';
import { useRevisionStore } from '../features/Revision/runtime';
import { refreshMarkdownDocumentSession } from '../features/document-session';
import { resolveBlockChromeHostSurfaceTargets } from '../ui/blockChromeHost/functions/resolveBlockChromeHostSurfaceTargets';
import { resolveBlockChromeRenderPlans } from '../ui/blockChromeHost/functions/resolveBlockChromeRenderPlans';
import { ensureWorkspaceLocalizationRegistered } from '@/domains/workspace/orchestration/ensureWorkspaceLocalizationRegistered';
import { loadDocumentFromDatabase } from './editorService';

const editors: Editor[] = [];
afterEach(() => { editors.splice(0).forEach(editor => editor.destroy()); vi.clearAllMocks(); });
const documentOf = (text: string): JSONContent => ({ type: 'doc', content: [{ type: 'rootBlock', attrs: { id: 'root-count' },
  content: [{ type: 'baseBlock', attrs: { id: 'content-count', blockType: 'base' }, content: [{ type: 'text', text }] }] }] });
function snapshot(text: string, versionNumber: number, pending = false): MarkdownRevisionSnapshot {
  return { content: documentOf(text), versionNumber, pendingRevisions: pending ? [{
    id: 'pending-count', revision: 1, blockId: 'root-count', newMarkdown: '现在已经修订完成', operation: 'update',
    source: 'ai', metaJson: null, createdAt: 1, updatedAt: 1,
  }] : [] };
}

it('不重新加载文档，接受修订及远端快照安装后字数自动同步', async () => {
  setActivePinia(createPinia());
  const editor = new Editor({ extensions: getAllExtensions({ layoutManagerInstance: ref(null), findReplaceStore: null }), content: documentOf('初始') });
  editors.push(editor);
  const fileStore = useFileStore();
  gateway.read.mockResolvedValueOnce({ success: true, data: snapshot('原文', 1) });
  await loadDocumentFromDatabase({ editor, stores: { fileStore, notificationStore: useNotificationStore(), annotationStore: ref(null) }, documentId: 'count-document', documentName: 'count.md' });
  const settings = useEditorDocumentSettingsStore();
  await vi.waitFor(() => expect(settings.characterCount).toBe(2));

  gateway.read.mockResolvedValueOnce({ success: true, data: snapshot('原文', 1, true) });
  await refreshMarkdownDocumentSession(editor, 'count-document');
  gateway.commit.mockResolvedValueOnce({ success: true, data: snapshot('现在已经修订完成', 2) });
  await useRevisionStore(editor).acceptAllRevisionsInDocument();
  await vi.waitFor(() => expect(settings.characterCount).toBe(8));
  expect(editor.state.doc.textContent).toBe('现在已经修订完成');

  gateway.read.mockResolvedValueOnce({ success: true, data: snapshot('再次更新正文', 3) });
  await refreshMarkdownDocumentSession(editor, 'count-document');
  await vi.waitFor(() => expect(settings.characterCount).toBe(6));
  expect(fileStore.currentFilePath).toBe('count-document');
});

function largeDocument(blockCount: number, firstText = '段落 1'): JSONContent {
  return {
    type: 'doc',
    content: Array.from({ length: blockCount }, (_, index) => ({
      type: 'rootBlock',
      attrs: { id: `large-root-${index + 1}` },
      content: [{
        type: 'baseBlock',
        attrs: { id: `large-content-${index + 1}`, blockType: 'base' },
        content: [{ type: 'text', text: index === 0 ? firstText : `段落 ${index + 1}` }],
      }],
    })),
  };
}

it('大文档拒绝块修订后复用的 rootBlock 仍保留 runtime handle 与左侧手柄宿主锚点', async () => {
  setActivePinia(createPinia());
  const editor = new Editor({
    extensions: getAllExtensions({ layoutManagerInstance: ref(null), findReplaceStore: null }),
    content: documentOf('初始'),
  });
  editors.push(editor);
  const fileStore = useFileStore();
  const baseLargeDoc = largeDocument(1500);
  gateway.read.mockResolvedValueOnce({
    success: true,
    data: {
      content: baseLargeDoc,
      versionNumber: 1,
      pendingRevisions: [{
        id: 'pending-large-1',
        revision: 1,
        blockId: 'large-root-1',
        newMarkdown: '修订后的首段',
        operation: 'update',
        source: 'ai',
        metaJson: null,
        createdAt: 1,
        updatedAt: 1,
      }],
    } satisfies MarkdownRevisionSnapshot,
  });

  await loadDocumentFromDatabase({
    editor,
    stores: { fileStore, notificationStore: useNotificationStore(), annotationStore: ref(null) },
    documentId: 'large-doc',
    documentName: 'large.md',
  });

  expect(getHydratedRootBlockRuntimeHandle('large-root-2', editor)?.getChromeAnchor()).toBeInstanceOf(HTMLElement);

  gateway.commit.mockResolvedValueOnce({
    success: true,
    data: {
      content: baseLargeDoc,
      versionNumber: 2,
      pendingRevisions: [],
    } satisfies MarkdownRevisionSnapshot,
  });
  await applyBlockRevisionToolbarAction({
    editor,
    blockId: 'large-root-1',
    action: 'reject',
  });

  const secondHandle = getHydratedRootBlockRuntimeHandle('large-root-2', editor);
  expect(secondHandle?.getChromeAnchor()).toBeInstanceOf(HTMLElement);

  const renderPlans = resolveBlockChromeRenderPlans({
    activeBlocks: [{ blockId: 'large-root-2', sources: ['hovered'] }],
    targetReadyBlockIds: new Set(['large-root-2']),
  });
  const surfaceTargets = resolveBlockChromeHostSurfaceTargets({
    shouldRender: true,
    renderPlans,
    hydratedRevisionIndicatorBlockIds: [],
    hydratedPinnedAnnotationHandleBlockIds: [],
    getRuntimeHandle: blockId => getHydratedRootBlockRuntimeHandle(blockId, editor),
  });
  expect(surfaceTargets.some(target => target.kind === 'left-handle' && target.blockId === 'large-root-2')).toBe(true);

  // 切到另一份文档时，旧文档被销毁的块不应遗留旧 handle。
  gateway.read.mockResolvedValueOnce({ success: true, data: snapshot('切到小文档', 1) });
  await loadDocumentFromDatabase({
    editor,
    stores: { fileStore, notificationStore: useNotificationStore(), annotationStore: ref(null) },
    documentId: 'small-doc',
    documentName: 'small.md',
  });
  expect(getHydratedRootBlockRuntimeHandle('large-root-2', editor)).toBeNull();
});

it('同文档的刷新和修订提交分别恢复，读取成功不代替用户的修订决定', async () => {
  setActivePinia(createPinia());
  const editor = new Editor({ extensions: getAllExtensions({ layoutManagerInstance: ref(null), findReplaceStore: null }), content: documentOf('初始') });
  editors.push(editor);
  const fileStore = useFileStore();
  const notificationStore = useNotificationStore();
  const data = snapshot('原文', 1, true);
  gateway.read.mockResolvedValueOnce({ success: true, data });
  await loadDocumentFromDatabase({ editor, stores: { fileStore, notificationStore, annotationStore: ref(null) }, documentId: 'article', documentName: 'article.md' });
  fileStore.setDirty(true);
  gateway.read.mockResolvedValueOnce({ success: false, error: 'read failed' });
  await refreshMarkdownDocumentSession(editor, 'article');
  gateway.commit.mockResolvedValueOnce({ success: false, error: 'commit failed' });
  await expect(useRevisionStore(editor).acceptAllRevisionsInDocument()).rejects.toThrow();
  expect(notificationStore.visible).toMatchObject([{ persistent: true }, { persistent: true }]);
  const revisionFailure = notificationStore.visible[1];
  gateway.read.mockResolvedValueOnce({ success: true, data });
  await refreshMarkdownDocumentSession(editor, 'article');
  expect(notificationStore.visible).toEqual([revisionFailure]);
  gateway.commit.mockResolvedValueOnce({ success: true, data: snapshot('现在已经修订完成', 2) });
  await useRevisionStore(editor).acceptAllRevisionsInDocument();
  expect(notificationStore.visible).toEqual([]);
});

it('刷新遇到新增块身份冲突时显示同一句冲突文案，保留本地内容且不出现内部编号', async () => {
  ensureWorkspaceLocalizationRegistered();
  setActivePinia(createPinia());
  const editor = new Editor({ extensions: getAllExtensions({ layoutManagerInstance: ref(null), findReplaceStore: null }), content: documentOf('初始') });
  editors.push(editor);
  const fileStore = useFileStore();
  const notificationStore = useNotificationStore();
  gateway.read.mockResolvedValueOnce({ success: true, data: snapshot('原文', 1) });
  await loadDocumentFromDatabase({ editor, stores: { fileStore, notificationStore, annotationStore: ref(null) }, documentId: 'conflict-doc', documentName: 'conflict.md' });
  const localAdded = editor.schema.nodeFromJSON({
    type: 'rootBlock',
    attrs: { id: 'shared-conflict-block' },
    content: [{ type: 'baseBlock', attrs: { id: 'local-added-content', blockType: 'base' }, content: [{ type: 'text', text: '本地新增' }] }],
  });
  editor.view.dispatch(editor.state.tr.insert(editor.state.doc.content.size, localAdded));
  fileStore.setDirty(true);
  gateway.read.mockResolvedValueOnce({
    success: true,
    data: {
      content: {
        type: 'doc',
        content: [
          documentOf('原文').content?.[0],
          {
            type: 'rootBlock',
            attrs: { id: 'shared-conflict-block' },
            content: [{ type: 'baseBlock', attrs: { id: 'remote-added-content', blockType: 'base' }, content: [{ type: 'text', text: '远端新增' }] }],
          },
        ],
      },
      versionNumber: 2,
      pendingRevisions: [],
    } satisfies MarkdownRevisionSnapshot,
  });

  await refreshMarkdownDocumentSession(editor, 'conflict-doc');

  expect(editor.state.doc.textContent).toContain('本地新增');
  expect(editor.state.doc.textContent).not.toContain('远端新增');
  expect(fileStore.isDirty).toBe(true);
  expect(notificationStore.visible.map(item => item.message)).toContain(
    '本地编辑与远端修改重叠，已保留本地内容，请先处理冲突。',
  );
  expect(notificationStore.visible.some(item => item.message.includes('shared-conflict-block'))).toBe(false);
});

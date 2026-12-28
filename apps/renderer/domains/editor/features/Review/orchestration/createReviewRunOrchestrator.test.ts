// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { Editor, Extension, Node } from '@tiptap/core';
import Document from '@tiptap/extension-document';
import Paragraph from '@tiptap/extension-paragraph';
import Text from '@tiptap/extension-text';
import { history, undo, redo } from '@tiptap/pm/history';
import { createPinia, setActivePinia } from 'pinia';
import { createApp, nextTick } from 'vue';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GenerationStreamError, type streamAgentRun } from '@app/model-inference';
import { createMarkdownAnnotation, type MarkdownAnnotation } from '@app/schemas';
import { useFileStore } from '@/app/active-document';
import { useUIStore } from '@shared/stores/ui';
import type { workspaceGateway } from '@shared/ipc/workspaceGateway';
import { EDITOR_MESSAGE_FALLBACKS } from '../../../definitions/editorMessageCatalog';
import { readAnnotationsFromDocument } from '../../Annotation/runtime';
import {
  beginMarkdownDocumentSession, closeMarkdownDocumentSession, loadMarkdownDocumentSession, syncMarkdownDocumentSession,
} from '../../document-session';
import { useReviewStore } from '../store/reviewStore';
import ReviewSidebar from '../ui/ReviewSidebar.vue';
import { createReviewRunOrchestrator } from './createReviewRunOrchestrator';

const mocks = vi.hoisted(() => ({ read: vi.fn<typeof workspaceGateway['read-document']>() }));
vi.mock('@shared/ipc/workspaceGateway', () => ({ workspaceGateway: { 'read-document': mocks.read } }));
vi.mock('../services/reviewAgentsService', () => ({
  listReviewAgents: async () => ({ success: true, data: { agents: [] } }),
}));

function createDeferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const Root = Node.create({ name: 'rootBlock', content: 'baseBlock',
  addAttributes: () => ({ id: { default: null }, annotations: { default: [] } }),
  renderHTML: () => ['section', 0] });
const Base = Paragraph.extend({ name: 'baseBlock', addAttributes: () => ({ id: { default: null } }) });
const reviewForRun = (reviewRunId = 'run-1', id = 'review') => createMarkdownAnnotation({
  id,
  content: '补充证据',
  author: '逻辑检查',
  timestamp: '2026-12-01T00:00:00Z',
  meta: { source: 'review', agentId: 'logicCheck', reviewRunId },
});
const oldReview = createMarkdownAnnotation({
  id: 'review-old',
  content: '历史审阅评论',
  author: '逻辑检查',
  timestamp: '2026-11-01T00:00:00Z',
  meta: { source: 'review', agentId: 'logicCheck', reviewRunId: 'run-old' },
});
const review = reviewForRun('run-1');
function content(annotations: MarkdownAnnotation[] = [], id = 'b1') {
  return { type: 'doc', content: [{ type: 'rootBlock', attrs: { id, annotations },
    content: [{ type: 'baseBlock', attrs: { id: 'p1' }, content: [{ type: 'text', text: '正文' }] }] }] };
}
function blocksContent(blockIds: string[], annotations: MarkdownAnnotation[] = []) {
  return { type: 'doc', content: blockIds.map((id, index) => ({
    type: 'rootBlock', attrs: { id, annotations: index === 0 ? annotations : [] },
    content: [{ type: 'baseBlock', attrs: { id: `${id}-p` },
      content: [{ type: 'text', text: `块${index + 1}` }] }],
  })) };
}
function removeRootBlock(editor: Editor, blockId: string) {
  editor.state.doc.forEach((node, offset) => {
    if (node.attrs.id === blockId) {
      editor.view.dispatch(editor.state.tr.delete(offset, offset + node.nodeSize));
    }
  });
}
type DocumentContent = ReturnType<typeof content> | ReturnType<typeof blocksContent>;
type Response = Awaited<ReturnType<typeof workspaceGateway['read-document']>>;
const baseline: Response = { success: true, data: { versionNumber: 1, pendingRevisions: [], content: content() } };
const latest: Response = { success: true, data: { versionNumber: 2, pendingRevisions: [], content: content([review]) } };
const cleanup: (() => void)[] = [];
async function open(documentId: string, annotations: MarkdownAnnotation[] = [], documentContent: DocumentContent = content(annotations)) {
  const editor = new Editor({ extensions: [Document.extend({ content: 'rootBlock+' }), Root, Base, Text,
    Extension.create({ name: 'history', addProseMirrorPlugins: () => [history()] })], content: documentContent });
  const session = beginMarkdownDocumentSession(editor, documentId, { setDirty: vi.fn(), reportError: vi.fn() });
  mocks.read.mockResolvedValueOnce({ success: true, data: { versionNumber: 1, pendingRevisions: [], content: documentContent } });
  await loadMarkdownDocumentSession(editor, session);
  useUIStore().setEditorInstance(editor);
  useFileStore().setFilePath(documentId);
  cleanup.push(() => editor.destroy());
  return { editor };
}
async function setup(documentContent?: DocumentContent) {
  const state = useReviewStore();
  state.selectAgent('logicCheck');
  state.setReviewGoal('核对论据');
  const { editor } = await open('doc-a', [], documentContent ?? content());
  const { read } = mocks;
  read.mockReset().mockResolvedValueOnce(baseline).mockResolvedValue(latest);
  const stream = vi.fn<typeof streamAgentRun>().mockResolvedValue(undefined);
  const openCommentsList = vi.fn();
  const closePanel = vi.fn();
  const notify = vi.fn();
  const save = vi.fn(async () => true);
  let seq = 0;
  const actions = createReviewRunOrchestrator(state, {
    getEditor: () => useUIStore().getEditor(),
    getCurrentDocumentId: () => useFileStore().currentFilePath,
    requestSaveBeforeAiInvoke: save,
    syncDocument: syncMarkdownDocumentSession,
    streamAgentRun: stream,
    openCommentsList,
    notifyError: notify,
    resolveMessage: key => EDITOR_MESSAGE_FALLBACKS[key],
    generateRunId: () => `run-${++seq}`,
  });
  return {
    editor,
    state,
    read,
    stream,
    openCommentsList,
    closePanel,
    notify,
    save,
    ...actions,
    startReview: (options?: { readonly onClosePanel?: () => void }) =>
      actions.startReview({ onClosePanel: closePanel, ...options }),
  };
}

beforeEach(() => {
  setActivePinia(createPinia());
  vi.stubGlobal('crypto', webcrypto);
});
afterEach(() => {
  useUIStore().setEditorInstance(null);
  cleanup.splice(0).forEach(dispose => dispose());
  vi.unstubAllGlobals();
});

it('审阅前保存期间关闭会话，迟到的保存结果不启动模型或弹出通知', async () => {
  const { editor, state, save, stream, notify, startReview } = await setup();
  const pending = createDeferred<boolean>();
  save.mockReturnValueOnce(pending.promise);
  const running = startReview();
  await closeMarkdownDocumentSession(editor, 'doc-a');
  pending.resolve(false);
  await running;
  expect(stream).not.toHaveBeenCalled();
  expect(notify).not.toHaveBeenCalled();
  expect(state.status).toBe('idle');
});

it('每段合并新增批注，后续角色使用新版本，跑完有新评论则关面板开列表，撤销和重做正文时保留已落库批注', async () => {
  const { editor, state, stream, openCommentsList, closePanel, startReview } = await setup();
  state.selectAgent('structure');
  stream.mockImplementationOnce(async () => { editor.view.dispatch(editor.state.tr.insertText('我的', 2)); });
  await startReview();
  expect(stream.mock.calls[0]?.[0].documentFragment).toContain('document_version: 1');
  expect(stream.mock.calls[1]?.[0].documentFragment).toContain('] 我的正文');
  expect(stream.mock.calls[1]?.[0].documentFragment).not.toContain('] 正文');
  expect(stream.mock.calls[1]?.[0].documentFragment).toContain('document_version: 2');
  expect(closePanel).toHaveBeenCalledTimes(1);
  expect(openCommentsList).toHaveBeenCalledTimes(1);
  expect(state.status).toBe('idle');
  expect(state.hasEmptyResult).toBe(false);
  expect(editor.state.doc.textContent).toBe('我的正文');
  expect(undo(editor.state, editor.view.dispatch)).toBe(true);
  expect(editor.state.doc.textContent).toBe('正文');
  expect(editor.state.doc.child(0).attrs.annotations).toEqual([review]);
  expect(redo(editor.state, editor.view.dispatch)).toBe(true);
  expect(editor.state.doc.textContent).toBe('我的正文');
  expect(editor.state.doc.child(0).attrs.annotations).toEqual([review]);
});

it('文档里只有旧评论而本次一条新评论都没有时，不开列表且在选角色页显示空结果说明；改动角色、换文档或再审后消失', async () => {
  const { state, read, openCommentsList, closePanel, notify, startReview, handleDocumentSwitch } = await setup(
    content([oldReview]),
  );
  read.mockReset().mockResolvedValue({
    success: true,
    data: { versionNumber: 1, pendingRevisions: [], content: content([oldReview]) },
  });

  await startReview();
  expect(closePanel).not.toHaveBeenCalled();
  expect(openCommentsList).not.toHaveBeenCalled();
  expect(notify).not.toHaveBeenCalled();
  expect(state.status).toBe('idle');
  expect(state.hasEmptyResult).toBe(true);

  // 改动所选角色后说明消失。
  state.selectAgent('structure');
  expect(state.hasEmptyResult).toBe(false);

  // 再次跑完仍无新评论 -> 再次显示；移除角色也会清除。
  await startReview();
  expect(state.hasEmptyResult).toBe(true);
  state.removeAgent('structure');
  expect(state.hasEmptyResult).toBe(false);

  // 再次跑完仍无新评论 -> 换文档清除。
  await startReview();
  expect(state.hasEmptyResult).toBe(true);
  handleDocumentSwitch('doc-b');
  expect(state.hasEmptyResult).toBe(false);
});

it('审阅开始时同步带入的新段落也在审阅范围内', async () => {
  const { read, stream, startReview } = await setup(blocksContent(['b1']));
  read.mockReset().mockResolvedValue({ success: true,
    data: { versionNumber: 2, pendingRevisions: [], content: blocksContent(['b1', 'b2']) } });
  await startReview();
  expect(stream.mock.calls[0]?.[0].documentFragment).toContain('块2');
  expect(stream.mock.calls[0]?.[0].documentFragment).toContain('document_version: 2');
});

it('两段之间删除后续段的块，后续请求不包含被删块', async () => {
  const ids = Array.from({ length: 82 }, (_, index) => `b${index + 1}`);
  const documentContent = blocksContent(ids);
  const { editor, state, read, stream, startReview } = await setup(documentContent);
  read.mockReset()
    .mockResolvedValueOnce({ success: true, data: { versionNumber: 1, pendingRevisions: [], content: documentContent } })
    .mockResolvedValue({ success: true, data: { versionNumber: 2, pendingRevisions: [], content: blocksContent(ids) } });
  stream.mockImplementationOnce(async () => { removeRootBlock(editor, 'b81'); });

  await startReview();

  expect(stream).toHaveBeenCalledTimes(2);
  expect(stream.mock.calls[0]?.[0].totalChunks).toBe(2);
  expect(stream.mock.calls[0]?.[0].documentFragment).toContain('块80');
  expect(stream.mock.calls[1]?.[0].chunkIndex).toBe(1);
  expect(stream.mock.calls[1]?.[0].documentFragment).toContain('块82');
  expect(stream.mock.calls[1]?.[0].documentFragment).not.toContain('块81');
  expect(stream.mock.calls[1]?.[0].documentFragment).toContain('document_version: 2');
  expect(state.status).toBe('idle');
  expect(state.hasEmptyResult).toBe(true);
});

it('整组块被删除时不发请求，进度仍走完', async () => {
  const ids = Array.from({ length: 81 }, (_, index) => `b${index + 1}`);
  const documentContent = blocksContent(ids);
  const { editor, state, read, stream, startReview } = await setup(documentContent);
  read.mockReset()
    .mockResolvedValueOnce({ success: true, data: { versionNumber: 1, pendingRevisions: [], content: documentContent } })
    .mockResolvedValue({ success: true, data: { versionNumber: 2, pendingRevisions: [], content: blocksContent(ids) } });
  stream.mockImplementationOnce(async () => { removeRootBlock(editor, 'b81'); });

  await startReview();

  expect(stream).toHaveBeenCalledOnce();
  expect(stream.mock.calls[0]?.[0].totalChunks).toBe(2);
  expect(state.status).toBe('idle');
  expect(state.hasEmptyResult).toBe(true);
});

it.each<[string, Response]>([
  ['读取失败', { success: false, error: 'read failed' }],
  ['版本缺失', { success: true, data: { pendingRevisions: [], content: content() } }],
])('段后%s时只通知一次，不显示完成或继续下一次调用', async (_, response) => {
  const { state, read, stream, notify, startReview } = await setup();
  state.selectAgent('structure');
  read.mockResolvedValue(response);
  await startReview();
  expect(notify).toHaveBeenCalledTimes(1);
  expect(stream).toHaveBeenCalledOnce();
  expect(state.status).toBe('idle');
  expect(state.progressState.phase).not.toBe('completed');
  expect(state.reviewGoal).toBe('核对论据');
});

it('审阅断流后同步已写批注，有新评论时关面板开列表并弹出本地化失败原因', async () => {
  const { editor, state, stream, openCommentsList, closePanel, notify, startReview } = await setup();
  stream.mockRejectedValueOnce(new GenerationStreamError('socket destroyed', 'transport_error'));
  await startReview();
  expect(readAnnotationsFromDocument(editor.state.doc)).toEqual([expect.objectContaining(review)]);
  expect(closePanel).toHaveBeenCalledTimes(1);
  expect(openCommentsList).toHaveBeenCalledTimes(1);
  expect(state.status).toBe('idle');
  expect(state.hasEmptyResult).toBe(false);
  expect(notify).toHaveBeenCalledTimes(1);
  expect(notify.mock.calls[0]?.[0]).toContain('连接中断');
});

it('审阅中途失败且本次没有新评论（仅有旧评论）时，回到选角色页、不开列表、弹出失败原因', async () => {
  const { state, read, stream, openCommentsList, closePanel, notify, startReview } = await setup(
    content([oldReview]),
  );
  read.mockReset().mockResolvedValue({
    success: true,
    data: { versionNumber: 1, pendingRevisions: [], content: content([oldReview]) },
  });
  stream.mockRejectedValueOnce(new GenerationStreamError('socket destroyed', 'transport_error'));
  await startReview();
  expect(closePanel).not.toHaveBeenCalled();
  expect(openCommentsList).not.toHaveBeenCalled();
  expect(state.status).toBe('idle');
  expect(state.hasEmptyResult).toBe(false);
  expect(notify).toHaveBeenCalledTimes(1);
  expect(notify.mock.calls[0]?.[0]).toContain('连接中断');
});

it('断流后读取批注期间用户主动取消，保留已落库评论并回到选角色页，不弹提示也不开列表', async () => {
  const { editor, state, read, stream, openCommentsList, closePanel, notify, startReview, cancelReview } = await setup();
  const pending = createDeferred<Response>();
  read.mockReturnValueOnce(pending.promise);
  stream.mockRejectedValueOnce(new GenerationStreamError('offline', 'transport_error'));
  const running = startReview();
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  cancelReview();
  pending.resolve(latest);
  await running;
  expect(readAnnotationsFromDocument(editor.state.doc)).toEqual([expect.objectContaining(review)]);
  expect(closePanel).not.toHaveBeenCalled();
  expect(openCommentsList).not.toHaveBeenCalled();
  expect(state.status).toBe('idle');
  expect(state.hasEmptyResult).toBe(false);
  expect(state.progressState.phase).toBe('idle');
  expect(notify).not.toHaveBeenCalled();
});

it('关闭面板中止请求，保留设置并静默返回配置页，不开列表', async () => {
  const { state, stream, read, openCommentsList, closePanel, notify, startReview, cancelReview } = await setup();
  const pending = createDeferred<void>();
  stream.mockReturnValueOnce(pending.promise);
  read.mockResolvedValue(baseline);
  const running = startReview();
  await vi.waitFor(() => expect(stream).toHaveBeenCalledOnce());
  cancelReview('panel-close');
  expect(stream.mock.calls[0]?.[2]?.aborted).toBe(true);
  pending.reject(new DOMException('Aborted', 'AbortError'));
  await running;
  expect(closePanel).not.toHaveBeenCalled();
  expect(openCommentsList).not.toHaveBeenCalled();
  expect(state.status).toBe('idle');
  expect(state.activeAgentIds).toEqual(['logicCheck']);
  expect(state.reviewGoal).toBe('核对论据');
  expect(notify).not.toHaveBeenCalled();
});

it('段后读取期间先卸载面板再切换文档，旧批注不写入任一编辑器', async () => {
  const { state, read, editor, notify, startReview, cancelReview, handleDocumentSwitch } = await setup();
  const pending = createDeferred<Response>();
  read.mockReturnValueOnce(pending.promise);
  const running = startReview();
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  useFileStore().setFilePath(null);
  cancelReview('panel-close');
  expect(state.status).toBe('idle');
  const closing = closeMarkdownDocumentSession(editor, 'doc-a');
  const next = await open('doc-b');
  handleDocumentSwitch('doc-b');
  pending.resolve(latest);
  await Promise.all([running, closing]);
  expect(next.editor.state.doc.child(0).attrs.annotations).toEqual([]);
  expect(editor.state.doc.child(0).attrs.annotations).toEqual([]);
  expect(state.status).toBe('idle');
  expect(notify).not.toHaveBeenCalled();
});

it('连续启动时旧运行的段后同步晚到，不覆盖新进度，已落库批注只出现一次', async () => {
  const { state, editor, stream, read, openCommentsList, closePanel, notify, startReview } = await setup();
  const secondReview = reviewForRun('run-2', 'review-2');
  const secondLatest: Response = {
    success: true,
    data: { versionNumber: 2, pendingRevisions: [], content: content([secondReview]) },
  };
  const pending = createDeferred<Response>();
  read.mockReset()
    .mockResolvedValueOnce(baseline)
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce(baseline)
    .mockResolvedValue(secondLatest);
  const first = startReview();
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  const second = startReview();
  pending.resolve(latest);
  await first;
  expect(stream.mock.calls[0]?.[2]?.aborted).toBe(true);
  expect(state.currentReviewRunId).toBe('run-2');
  await second;
  expect(editor.state.doc.child(0).attrs.annotations).toEqual([secondReview]);
  expect(closePanel).toHaveBeenCalledTimes(1);
  expect(openCommentsList).toHaveBeenCalledTimes(1);
  expect(state.status).toBe('idle');
  expect(notify).not.toHaveBeenCalled();
});

it('已有旧审阅评论的文档打开审阅面板停留在选角色页，无历史审阅按钮，空结果提示可正常显示与消失', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  const pinia = createPinia();
  setActivePinia(pinia);
  const mount = () => {
    const host = document.createElement('div');
    const app = createApp(ReviewSidebar).use(pinia);
    app.mount(host);
    return { app, host };
  };
  await open('doc-a');
  mount().app.unmount();
  await open('doc-b', [oldReview]);
  const { app, host } = mount();
  const state = useReviewStore();
  expect(state.status).toBe('idle');
  expect(host.querySelector('.review-setup-view')).not.toBeNull();
  expect(host.textContent).not.toContain('已有审阅');
  expect(host.textContent).not.toContain('历史审阅评论');

  state.resetReview({ emptyResult: true });
  await nextTick();
  expect(host.querySelector('.review-setup-empty-notice')?.textContent?.trim()).toBe('没有发现需要评论的地方。');

  state.selectAgent('logicCheck');
  await nextTick();
  expect(host.querySelector('.review-setup-empty-notice')).toBeNull();
  app.unmount();
});

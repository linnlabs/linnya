// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { Editor, Extension, Node } from '@tiptap/core';
import Document from '@tiptap/extension-document';
import Paragraph from '@tiptap/extension-paragraph';
import Text from '@tiptap/extension-text';
import { history, undo, redo } from '@tiptap/pm/history';
import { createPinia, setActivePinia } from 'pinia';
import { createApp } from 'vue';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GenerationStreamError, type streamAgentRun } from '@app/model-inference';
import { createMarkdownAnnotation, type MarkdownAnnotation } from '@app/schemas';
import { useFileStore } from '@/app/active-document';
import { useUIStore } from '@shared/stores/ui';
import type { workspaceGateway } from '@shared/ipc/workspaceGateway';
import { EDITOR_MESSAGE_FALLBACKS } from '../../../definitions/editorMessageCatalog';
import { useAnnotationStore } from '../../Annotation/useAnnotationStore.js';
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
const review = createMarkdownAnnotation({ id: 'review', content: '补充证据', author: '逻辑检查',
  timestamp: '2026-12-01T00:00:00Z', meta: { source: 'review', agentId: 'logicCheck' } });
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
  const store = useAnnotationStore({ editor });
  store.initialize();
  const session = beginMarkdownDocumentSession(editor, documentId, { setDirty: vi.fn(), reportError: vi.fn() });
  mocks.read.mockResolvedValueOnce({ success: true, data: { versionNumber: 1, pendingRevisions: [], content: documentContent } });
  await loadMarkdownDocumentSession(editor, session);
  useUIStore().setEditorInstance(Object.assign(editor, { annotationStore: store }));
  useFileStore().setFilePath(documentId);
  cleanup.push(() => { store.cleanup(); editor.destroy(); });
  return { editor, store };
}
async function setup(documentContent?: DocumentContent) {
  const state = useReviewStore();
  state.selectAgent('logicCheck');
  state.setReviewGoal('核对论据');
  const { editor, store } = await open('doc-a', [], documentContent ?? content());
  const { read } = mocks;
  read.mockReset().mockResolvedValueOnce(baseline).mockResolvedValue(latest);
  const stream = vi.fn<typeof streamAgentRun>().mockResolvedValue(undefined);
  const notify = vi.fn();
  const save = vi.fn(async () => true);
  let seq = 0;
  const actions = createReviewRunOrchestrator(state, {
    getEditor: () => useUIStore().getEditor(),
    getCurrentDocumentId: () => useFileStore().currentFilePath,
    requestSaveBeforeAiInvoke: save,
    syncDocument: syncMarkdownDocumentSession,
    streamAgentRun: stream,
    notifyError: notify,
    resolveMessage: key => EDITOR_MESSAGE_FALLBACKS[key],
    generateRunId: () => `run-${++seq}`,
  });
  return { editor, store, state, read, stream, notify, save, ...actions };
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

it('每段合并新增批注，后续角色使用新版本，撤销和重做正文时保留已落库批注', async () => {
  const { editor, state, stream, startReview } = await setup();
  state.selectAgent('structure');
  stream.mockImplementationOnce(async () => { editor.view.dispatch(editor.state.tr.insertText('我的', 2)); });
  await startReview();
  expect(stream.mock.calls[0]?.[0].documentFragment).toContain('document_version: 1');
  expect(stream.mock.calls[1]?.[0].documentFragment).toContain('] 我的正文');
  expect(stream.mock.calls[1]?.[0].documentFragment).not.toContain('] 正文');
  expect(stream.mock.calls[1]?.[0].documentFragment).toContain('document_version: 2');
  expect(state.status).toBe('results');
  expect(state.progress).toBe(100);
  expect(editor.state.doc.textContent).toBe('我的正文');
  expect(undo(editor.state, editor.view.dispatch)).toBe(true);
  expect(editor.state.doc.textContent).toBe('正文');
  expect(editor.state.doc.child(0).attrs.annotations).toEqual([review]);
  expect(redo(editor.state, editor.view.dispatch)).toBe(true);
  expect(editor.state.doc.textContent).toBe('我的正文');
  expect(editor.state.doc.child(0).attrs.annotations).toEqual([review]);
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
  expect(state.progress).toBe(100);
  expect(state.status).toBe('results');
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
  expect(state.progress).toBe(100);
  expect(state.status).toBe('results');
  expect(state.progressState.phase).toBe('completed');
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

it('审阅断流后同步已写批注，显示结果和一条本地化失败原因', async () => {
  const { state, store, stream, notify, startReview } = await setup();
  stream.mockRejectedValueOnce(new GenerationStreamError('socket destroyed', 'transport_error'));
  await startReview();
  expect(store.getAnnotationById('review')).toMatchObject(review);
  expect(state.status).toBe('results');
  expect(state.progressState.phase).toBe('failed');
  expect(notify).toHaveBeenCalledTimes(1);
  expect(notify.mock.calls[0]?.[0]).toContain('连接中断');
});

it('断流后读取批注期间取消，保留已落库结果且不弹失败通知', async () => {
  const { state, read, store, stream, notify, startReview, cancelReview } = await setup();
  const pending = createDeferred<Response>();
  read.mockReturnValueOnce(pending.promise);
  stream.mockRejectedValueOnce(new GenerationStreamError('offline', 'transport_error'));
  const running = startReview();
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  cancelReview();
  pending.resolve(latest);
  await running;
  expect(store.getAnnotationById('review')).toMatchObject(review);
  expect(state.status).toBe('results');
  expect(state.progressState.phase).toBe('idle');
  expect(notify).not.toHaveBeenCalled();
});

it('关闭面板中止请求，无批注时保留设置并静默返回配置页', async () => {
  const { state, stream, read, notify, startReview, cancelReview } = await setup();
  const pending = createDeferred<void>();
  stream.mockReturnValueOnce(pending.promise);
  read.mockResolvedValue(baseline);
  const running = startReview();
  await vi.waitFor(() => expect(stream).toHaveBeenCalledOnce());
  cancelReview('panel-close');
  expect(stream.mock.calls[0]?.[2]?.aborted).toBe(true);
  pending.reject(new DOMException('Aborted', 'AbortError'));
  await running;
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
  const { state, editor, stream, read, notify, startReview } = await setup();
  const pending = createDeferred<Response>();
  read.mockReturnValueOnce(pending.promise);
  const first = startReview();
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  const second = startReview();
  pending.resolve(latest);
  await first;
  expect(stream.mock.calls[0]?.[2]?.aborted).toBe(true);
  expect(state.currentReviewRunId).toBe('run-2');
  await second;
  expect(editor.state.doc.child(0).attrs.annotations).toEqual([review]);
  expect(state.status).toBe('results');
  expect(state.progress).toBe(100);
  expect(notify).not.toHaveBeenCalled();
});

it('侧栏关闭时切换到已有审阅批注的文档，首次重开直接显示批注', async () => {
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
  await open('doc-b', [review]);
  const { app, host } = mount();
  expect(host.textContent).toContain('补充证据');
  app.unmount();
});

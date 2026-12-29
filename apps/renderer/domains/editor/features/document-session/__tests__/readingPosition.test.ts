// @vitest-environment jsdom
import { Node, type JSONContent } from '@tiptap/core';
import Document from '@tiptap/extension-document';
import Paragraph from '@tiptap/extension-paragraph';
import Text from '@tiptap/extension-text';
import { TextSelection } from '@tiptap/pm/state';
import { Editor } from '@tiptap/vue-3';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { MarkdownRevisionSnapshot } from '@app/schemas';
import { INITIAL_EDITOR_FOCUS_DELAY_MS, scheduleInitialEditorFocus } from '../../../core/initialFocusPolicy';
import { beginMarkdownDocumentSession, closeMarkdownDocumentSession, loadMarkdownDocumentSession, restoreReadingPosition, syncMarkdownDocumentSession } from '../index';

const mocks = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock('@/shared/ipc/workspaceGateway', () => ({ workspaceGateway: { 'read-document': mocks.read } }));
// jsdom 不提供 WASM URL 服务，使用同一解析器的正式 Node 加载端口。
vi.mock('../../../services/markdownRuntime/parser', async () => {
  const { parseMarkdownToBlocksInNode } = await import('src/domains/markdown/features/normalization');
  return { parseMarkdownToBlockEvents: parseMarkdownToBlocksInNode };
});

const Root = Node.create({ name: 'rootBlock', group: 'block', content: 'baseBlock',
  addAttributes: () => ({ id: { default: null, renderHTML: attributes => ({ 'data-id': attributes.id }) }, annotations: { default: [] } }),
  parseHTML: () => [{ tag: 'section' }], renderHTML: ({ HTMLAttributes }) => ['section', HTMLAttributes, 0] });
const Base = Paragraph.extend({ name: 'baseBlock', addAttributes: () => ({ id: { default: null } }) });

/** 每个根块 50px 高，从上往下排；块 ID 是 b0、b1…，正文“第 N 段”。 */
const BLOCK_HEIGHT = 50;
const VIEWPORT_TOP = 100;
const paragraphs = (ids: readonly string[]): JSONContent => ({ type: 'doc', content: ids.map(id => ({
  type: 'rootBlock', attrs: { id }, content: [{ type: 'baseBlock', content: [{ type: 'text', text: `第 ${id.slice(1)} 段` }] }],
})) });
const snapshot = (ids: readonly string[]): MarkdownRevisionSnapshot => ({ content: paragraphs(ids), pendingRevisions: [], versionNumber: 1 });
const ids = (from: number, to: number) => Array.from({ length: to - from }, (_, index) => `b${from + index}`);

const editors: Editor[] = [];
/** 文档页面的结构：编辑器挂在可滚动的 .editor-shell 里。jsdom 不排版，块的位置按滚动量和顺序算出来。 */
function mountEditor(height = 600) {
  const shell = document.createElement('div');
  shell.className = 'editor-shell';
  let scrollTop = 0;
  const scrollTo = vi.fn((options: ScrollToOptions) => { scrollTop = options.top ?? scrollTop; });
  Object.defineProperties(shell, {
    clientHeight: { value: height },
    scrollTop: { get: () => scrollTop, set: (value: number) => { scrollTop = value; } },
    scrollTo: { value: scrollTo },
    getBoundingClientRect: { value: () => new DOMRect(0, VIEWPORT_TOP, 800, height) },
  });
  document.body.append(shell);
  const editor = new Editor({ element: shell, extensions: [Document.extend({ content: 'rootBlock+' }), Root, Base, Text], content: paragraphs(['b0']) });
  editors.push(editor);
  const layout = () => [...editor.view.dom.children].forEach((child, index) => Object.defineProperty(child, 'getBoundingClientRect', {
    configurable: true, value: () => new DOMRect(0, VIEWPORT_TOP + index * BLOCK_HEIGHT - scrollTop, 800, BLOCK_HEIGHT),
  }));
  return { editor, shell, scrollTo, layout, scrollBy: (top: number) => { scrollTop = top; layout(); } };
}
async function open(editor: Editor, data: MarkdownRevisionSnapshot) {
  mocks.read.mockResolvedValueOnce({ success: true, data });
  await loadMarkdownDocumentSession(editor, beginMarkdownDocumentSession(editor, 'weekly', { setDirty: vi.fn(), reportError: vi.fn() }));
}
function selectText(editor: Editor, text: string) {
  let found: TextSelection | null = null;
  editor.state.doc.descendants((node, pos) => {
    const index = node.isText ? (node.text ?? '').indexOf(text) : -1;
    if (index >= 0 && !found) found = TextSelection.create(editor.state.doc, pos + index, pos + index + text.length);
  });
  if (!found) throw new Error(`文档里没有“${text}”`);
  editor.view.dispatch(editor.state.tr.setSelection(found));
}
const selectedText = (editor: Editor) => editor.state.doc.textBetween(editor.state.selection.from, editor.state.selection.to);

beforeEach(() => { vi.clearAllMocks(); });
afterEach(() => {
  vi.useRealTimers();
  editors.splice(0).forEach(editor => editor.destroy());
  document.body.replaceChildren();
});

it('切到别的文档再回来：回到离开时视口顶端那一块的同一处、选区还在；期间前面多了内容也按块找回，晚到的首开聚焦不把光标拉回开头', async () => {
  const before = mountEditor();
  await open(before.editor, snapshot(ids(0, 30)));
  before.scrollBy(520);
  selectText(before.editor, '12 ');
  before.editor.view.focus();
  expect(document.activeElement).toBe(before.editor.view.dom);
  await closeMarkdownDocumentSession(before.editor, 'weekly');
  expect(document.activeElement).not.toBe(before.editor.view.dom);

  // 文档外壳按文档挂载，回来时是一个新编辑器；离开期间开头被插入了两段。
  const after = mountEditor();
  await open(after.editor, snapshot(['new-1', 'new-2', ...ids(0, 30)]));
  after.layout();
  vi.useFakeTimers();
  scheduleInitialEditorFocus({ editor: after.editor });
  await restoreReadingPosition(after.editor, 'weekly');

  // 离开时 b10 顶端在视口上方 20px（10×50−520）；现在 b10 排在第 12 位，滚到 12×50+20。
  expect(after.scrollTo).toHaveBeenCalledWith({ top: 620, behavior: 'auto' });
  expect(selectedText(after.editor)).toBe('12 ');

  vi.advanceTimersByTime(INITIAL_EDITOR_FOCUS_DELAY_MS);
  expect(selectedText(after.editor)).toBe('12 ');
  expect(after.scrollTo).toHaveBeenCalledTimes(1);
});

it('关闭会话时正在组字，保留输入法的焦点，不主动截断组合输入', async () => {
  const { editor } = mountEditor();
  await open(editor, snapshot(ids(0, 3)));
  const { dom } = editor.view;
  editor.view.focus();
  dom.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
  expect(editor.view.composing).toBe(true);

  await closeMarkdownDocumentSession(editor, 'weekly');

  expect(document.activeElement).toBe(dom);
  dom.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
});

it('第一次打开的文档照常把光标放在第一段；外壳收起时量不出位置，不覆盖上一次记下的位置', async () => {
  const first = mountEditor();
  await open(first.editor, snapshot(ids(0, 30)));
  first.layout();
  vi.useFakeTimers();
  scheduleInitialEditorFocus({ editor: first.editor });
  await restoreReadingPosition(first.editor, 'never-opened');
  vi.advanceTimersByTime(INITIAL_EDITOR_FOCUS_DELAY_MS);
  vi.useRealTimers();
  expect(first.scrollTo).not.toHaveBeenCalled();
  expect(first.editor.state.selection.from).toBe(2);

  first.scrollBy(300);
  const search = document.createElement('input');
  document.body.append(search);
  search.focus();
  await closeMarkdownDocumentSession(first.editor, 'weekly');
  expect(document.activeElement).toBe(search);
  const collapsed = mountEditor(0);
  await open(collapsed.editor, snapshot(ids(0, 30)));
  collapsed.layout();
  await closeMarkdownDocumentSession(collapsed.editor, 'weekly');

  const back = mountEditor();
  await open(back.editor, snapshot(ids(0, 30)));
  back.layout();
  await restoreReadingPosition(back.editor, 'weekly');
  expect(back.scrollTo).toHaveBeenCalledWith({ top: 300, behavior: 'auto' });
});

it('长文挂载前导航取消，即使再也没有下一帧也释放队列，原正文和新会话都不受影响', async () => {
  const { editor } = mountEditor();
  const before = editor.state.doc;
  const request = new AbortController();
  const session = beginMarkdownDocumentSession(editor, 'report', { setDirty: vi.fn(), reportError: vi.fn() });
  mocks.read.mockResolvedValueOnce({ success: true, data: snapshot(ids(0, 1500)) });
  vi.useFakeTimers();
  const loading = loadMarkdownDocumentSession(editor, session, () => request.signal.throwIfAborted(), request.signal);
  await vi.advanceTimersByTimeAsync(0);
  expect(editor.state.doc).toBe(before);
  const cancelled = new Error('已切换文档');
  request.abort(cancelled);
  await expect(loading).rejects.toBe(cancelled);
  expect(session.snapshot).toBeNull();
  expect(editor.state.doc).toBe(before);
  await open(editor, snapshot(['b1']));
  expect(editor.state.doc.textContent).toBe('第 1 段');
});

it('长文切回仅沿用本篇的共享估高，在挂载正文前生效', async () => {
  const before = mountEditor();
  await open(before.editor, snapshot(ids(0, 1500)));
  before.layout();
  before.editor.view.dom.style.setProperty('--editor-placeholder-height', '84px');
  await closeMarkdownDocumentSession(before.editor, 'weekly');

  const next = mountEditor();
  const root = next.editor.view.dom;
  const readHeight = () => root.style.getPropertyValue('--editor-placeholder-height');
  const installed: string[] = [];
  const loadBaseline = () => installed.push(readHeight());
  for (const documentId of ['separate', 'weekly', 'next']) {
    mocks.read.mockResolvedValueOnce({ success: true, data: snapshot(ids(0, 1500)) });
    await loadMarkdownDocumentSession(next.editor, beginMarkdownDocumentSession(next.editor, documentId, {
      setDirty: vi.fn(), reportError: vi.fn(), loadBaseline,
    }));
  }
  expect(installed).toEqual(['', '84px', '']);
});

it('长文等挂载时窗口隐藏，停帧也会完成打开并按顺序装入外部更新', async () => {
  const { editor } = mountEditor();
  const session = beginMarkdownDocumentSession(editor, 'hidden', { setDirty: vi.fn(), reportError: vi.fn() });
  mocks.read.mockResolvedValueOnce({ success: true, data: snapshot(ids(0, 1500)) })
    .mockResolvedValueOnce({ success: true, data: { ...snapshot(['b1']), versionNumber: 2 } });
  vi.useFakeTimers();
  const loading = loadMarkdownDocumentSession(editor, session, undefined, new AbortController().signal);
  await vi.advanceTimersByTimeAsync(0);
  expect(session.snapshot).toBeNull();
  const syncing = syncMarkdownDocumentSession(editor, 'hidden');
  document.dispatchEvent(new Event('visibilitychange'));
  expect(await loading).toBe(true);
  expect(await syncing).toBe(2);
  expect(editor.state.doc.textContent).toBe('第 1 段');
});

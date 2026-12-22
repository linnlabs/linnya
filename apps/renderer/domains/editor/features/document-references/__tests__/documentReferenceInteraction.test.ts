// @vitest-environment jsdom
import { createPinia, setActivePinia } from 'pinia';
import { defineComponent, h, nextTick } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Editor } from '@tiptap/core';
import {
  clearLocalizationRegistryForTest,
  registerMessageCatalogs,
  useLocalizationStore,
} from '@app/localization';
import { EDITOR_MESSAGE_CATALOG } from '../../../definitions/editorMessageCatalog';
import { createMarkdownDocumentExtensions } from '@linnya/markdown-document-core';
import type { DocumentReferencePresentation } from '@app/schemas';
import { createDocumentReferenceExtension } from '../orchestration/createDocumentReferenceExtension';
import { formatDocumentReferenceMarkdown } from '../functions/documentReferenceMarkdown';
import { createDocumentReferenceNodeView } from '../ui/createDocumentReferenceNodeView';
import type { DocumentReferenceUiPort } from '../definitions/documentReferenceUi';
import { createEditorFocusBoundary } from '@/domains/editor/shared/focus';

beforeEach(() => setActivePinia(createPinia()));
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  clearLocalizationRegistryForTest();
  document.body.replaceChildren();
});
const presentation: DocumentReferencePresentation = {
  documentId: 'target',
  title: 'Target',
  nodeType: 'document',
  path: 'workspace:/Target.md',
  status: 'available',
};
function port() {
  const changed = { current: () => {} };
  const value: DocumentReferenceUiPort = {
    getProjectId: () => 'project',
    query: async () => [],
    resolve: vi.fn(async () => presentation),
    readCached: () => presentation,
    resolveBlock: vi.fn(async () => ({ status: 'found' as const, label: '一、背景' })),
    readOutline: vi.fn(async () => []),
    subscribe(_documentId, listener) {
      changed.current = listener;
      return () => {
        changed.current = () => {};
      };
    },
    mountPreview: vi.fn(async () => () => {}),
    renderIcon: () => () => {},
    readIcon: () => defineComponent({ render: () => null }),
    open: vi.fn(async () => {}),
    dispose: vi.fn(),
    report: vi.fn(),
  };

  return { value, changed };
}
const wholeDocument = { documentId: 'target', referenceId: 'ref', blockId: null };
const fromSource = { readSourceDocumentId: () => 'source' };
describe('document reference interaction', () => {
  it('writes readable Unicode paths through the shared reference path encoding', () => {
    expect(formatDocumentReferenceMarkdown({
      documentId: 'target', title: '待定事项.md', nodeType: 'document',
      path: 'workspace:/工作底稿/待定事项（建议） (100%) #1.md', status: 'available',
    })).toBe('[待定事项.md](workspace:/工作底稿/待定事项（建议）%20%28100%25%29%20%231.md)');
  });
  it('uses the production content schema and keeps reference IDs through JSON reload', () => {
    const f = port();
    const editor = new Editor({
      extensions: createMarkdownDocumentExtensions([createDocumentReferenceExtension(f.value)]),
      content: {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              { type: 'documentReference', attrs: { documentId: 'target', referenceId: 'ref' } },
            ],
          },
        ],
      },
    });
    try {
      expect(editor.getJSON().content?.[0]?.content?.[0]).toMatchObject({
        type: 'documentReference',
        attrs: { documentId: 'target', referenceId: 'ref' },
      });
      expect(editor.getMarkdown()).toContain('workspace:/Target.md');
    } finally {
      editor.destroy();
    }
    expect(f.value.dispose).toHaveBeenCalledOnce();
  });
  it('opens by stable identity on Enter, refreshes target state and unsubscribes on destruction', async () => {
    const f = port();
    const view = createDocumentReferenceNodeView(wholeDocument, f.value, fromSource);
    document.body.append(view.dom);
    await vi.waitFor(() => expect(view.dom.textContent).toBe('Target'));
    view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await vi.waitFor(() => expect(f.value.open).toHaveBeenCalledWith(presentation, { blockId: null, sourceDocumentId: 'source' }));
    vi.mocked(f.value.resolve).mockResolvedValue({
      ...presentation,
      title: null,
      path: null,
      status: 'outside_project',
    });
    f.changed.current();
    await vi.waitFor(() => expect(view.dom.textContent).toBe('其他项目的文档'));
    view.destroy();
    vi.mocked(f.value.resolve).mockClear();
    f.changed.current();
    expect(f.value.resolve).not.toHaveBeenCalled();
  });
  it('does not open a delayed preview after the pointer has already left', async () => {
    vi.useFakeTimers();
    const f = port();
    let resolve: ((value: DocumentReferencePresentation) => void) | undefined;
    vi.mocked(f.value.resolve).mockImplementation(
      () =>
        new Promise(done => {
          resolve = done;
        })
    );
    const view = createDocumentReferenceNodeView(wholeDocument, f.value, fromSource);
    document.body.append(view.dom);
    view.dom.dispatchEvent(new MouseEvent('mouseenter'));
    await vi.advanceTimersByTimeAsync(400);
    view.dom.dispatchEvent(new MouseEvent('mouseleave'));
    await vi.advanceTimersByTimeAsync(250);
    resolve?.(presentation);
    await Promise.resolve();
    await Promise.resolve();
    expect(document.querySelector('.document-reference-preview')).toBeNull();
    expect(f.value.mountPreview).not.toHaveBeenCalled();
    view.destroy();
  });
  it('keeps the shared preview mounted when the target changes and releases it on destruction', async () => {
    vi.useFakeTimers();
    const f = port(),
      dispose = vi.fn();
    vi.mocked(f.value.mountPreview).mockResolvedValue(dispose);
    const view = createDocumentReferenceNodeView(wholeDocument, f.value, fromSource);
    document.body.append(view.dom);
    view.dom.dispatchEvent(new MouseEvent('mouseenter'));
    await vi.advanceTimersByTimeAsync(400);
    expect(f.value.mountPreview).toHaveBeenCalledWith(
      'target',
      null,
      expect.any(HTMLElement),
      expect.any(AbortSignal),
      expect.any(Function)
    );
    const panel = document.querySelector('.document-reference-preview');
    // 目标被修改或改名：标签跟着刷新，正在看的浮层留在原处，由共用预览自己换内容。
    vi.mocked(f.value.resolve).mockResolvedValue({ ...presentation, title: 'Renamed' });
    f.changed.current();
    await vi.waitFor(() => expect(view.dom.textContent).toBe('Renamed'));
    expect(dispose).not.toHaveBeenCalled();
    expect(document.querySelector('.document-reference-preview')).toBe(panel);
    expect(f.value.mountPreview).toHaveBeenCalledOnce();
    view.destroy();
    expect(dispose).toHaveBeenCalledOnce();
    expect(document.querySelector('.document-reference-preview')).toBeNull();
  });
  it('still opens the preview when the target changes while it is being read', async () => {
    vi.useFakeTimers();
    const f = port();
    const reads: ((value: DocumentReferencePresentation) => void)[] = [];
    const view = createDocumentReferenceNodeView(wholeDocument, f.value, fromSource);
    document.body.append(view.dom);
    await vi.waitFor(() => expect(view.dom.textContent).toBe('Target'));
    vi.mocked(f.value.resolve).mockImplementation(
      () =>
        new Promise(done => {
          reads.push(done);
        })
    );
    view.dom.dispatchEvent(new MouseEvent('mouseenter'));
    await vi.advanceTimersByTimeAsync(150);
    expect(reads).toHaveLength(1);
    // 悬停的那次读取还没回来，目标又变了一次。
    f.changed.current();
    for (const done of reads.splice(0)) done(presentation);
    await vi.advanceTimersByTimeAsync(0);
    expect(f.value.mountPreview).toHaveBeenCalledOnce();
    expect(document.querySelector('.document-reference-preview')).not.toBeNull();
    view.destroy();
  });
  describe('@ 候选菜单', () => {
    const atRoot = { documentId: 'slide', title: 'Slides.slides', nodeType: 'slides', path: 'workspace:/Slides.slides', projectId: 'project' };
    const nested = { documentId: 'notes', title: '纪要.md', nodeType: 'document', path: 'workspace:/资料/访谈/纪要.md', projectId: 'project' };
    const menuRows = () => [...document.querySelectorAll('.document-reference-menu .select-option')];
    const emptyHint = () => document.querySelector('.editor-suggestion-popup__empty');

    function openEditor(query: DocumentReferenceUiPort['query']) {
      const readIcon = vi.fn(() => defineComponent({ render: () => h('svg', { 'data-test-icon': 'slides' }) }));
      const element = document.createElement('div');
      document.body.append(element);
      const editor = new Editor({
        element,
        extensions: createMarkdownDocumentExtensions([createDocumentReferenceExtension({ ...port().value, query, readIcon })]),
      });
      // jsdom 不排版，光标矩形由这里给出。
      vi.spyOn(editor.view, 'coordsAtPos').mockReturnValue({ left: 0, right: 0, top: 0, bottom: 0 });
      return { editor, readIcon };
    }
    function pressEnter(editor: Editor): void {
      const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
      editor.view.someProp('handleKeyDown', handle => handle(editor.view, event));
    }

    it('显示类型图标、根目录只显示名字、子目录显示所在文件夹，回车插入第一项并关闭', async () => {
      const { editor, readIcon } = openEditor(async () => [atRoot, nested]);
      editor.commands.insertContent('@');
      await vi.waitFor(() => expect(menuRows()).toHaveLength(2));
      expect(menuRows().map(row => row.querySelector('.option-label')?.textContent)).toEqual(['Slides.slides', '纪要.md']);
      expect(menuRows().map(row => row.querySelector('.option-shortcut')?.textContent ?? null)).toEqual([null, '资料/访谈']);
      expect(readIcon).toHaveBeenCalledWith('slides');
      expect(document.querySelector('[data-test-icon=slides]')).not.toBeNull();
      pressEnter(editor);
      expect(editor.getJSON().content?.[0]?.content?.[0]).toMatchObject({ type: 'documentReference', attrs: { documentId: 'slide' } });
      expect(document.querySelector('.document-reference-menu')).toBeNull();
      editor.destroy();
    });

    it('没有匹配时给出提示，回车照常换行，提示随之关闭', async () => {
      const { editor } = openEditor(async () => []);
      editor.commands.insertContent('@没有这篇');
      await vi.waitFor(() => expect(emptyHint()?.textContent?.trim()).toBe('没有匹配的文档'));
      expect(document.querySelector('.document-reference-menu')).toBeNull();
      pressEnter(editor);
      expect(editor.state.doc.childCount).toBe(2);
      expect(editor.state.doc.firstChild?.textContent).toBe('@没有这篇');
      expect(emptyHint()).toBeNull();
      editor.destroy();
    });
  });
  it('shared preview controls remain in the editor focus boundary and close releases the mount', async () => {
    vi.useFakeTimers();
    const f = port(),
      leave = vi.fn(),
      dispose = vi.fn();
    const host = document.createElement('div'),
      external = document.createElement('button');
    document.body.append(host, external);
    const focus = createEditorFocusBoundary(host, leave);
    vi.mocked(f.value.mountPreview).mockImplementation(async (_id, _block, element) => {
      const next = document.createElement('button');
      next.textContent = '下一页';
      next.onclick = () => {
        next.textContent = '第2页';
      };
      element.append(next);
      return dispose;
    });
    const view = createDocumentReferenceNodeView(wholeDocument, f.value, { registerFocusPortal: focus.registerPortal, readSourceDocumentId: () => null });
    host.append(view.dom);
    view.dom.focus();
    view.dom.dispatchEvent(new MouseEvent('mouseenter'));
    await vi.advanceTimersByTimeAsync(400);
    const next = document.querySelector<HTMLButtonElement>('.document-reference-preview button');
    if (!next) throw new Error('Preview control is missing');
    next.focus();
    next.click();
    expect(next.textContent).toBe('第2页');
    expect(leave).not.toHaveBeenCalled();
    external.focus();
    expect(leave).toHaveBeenCalledOnce();
    focus.destroy();
    view.destroy();
    expect(dispose).toHaveBeenCalledOnce();
  });
  it('aborts pending shared mounts when the pointer leaves and releases a late disposer', async () => {
    vi.useFakeTimers();
    const f = port(),
      dispose = vi.fn();
    let finish: ((value: () => void) => void) | undefined;
    vi.mocked(f.value.mountPreview).mockImplementation(
      () =>
        new Promise(resolve => {
          finish = resolve;
        })
    );
    const view = createDocumentReferenceNodeView(wholeDocument, f.value, fromSource);
    document.body.append(view.dom);
    view.dom.dispatchEvent(new MouseEvent('mouseenter'));
    await vi.advanceTimersByTimeAsync(400);
    const signal = vi.mocked(f.value.mountPreview).mock.calls[0][3];
    view.dom.dispatchEvent(new MouseEvent('mouseleave'));
    await vi.advanceTimersByTimeAsync(200);
    expect(signal.aborted).toBe(true);
    finish?.(dispose);
    await Promise.resolve();
    expect(dispose).toHaveBeenCalledOnce();
    view.destroy();
  });
  it('编辑表面先销毁时，关闭仍聚焦的浮层不能反向触发迟到保存', async () => {
    vi.useFakeTimers();
    const f = port(),
      leave = vi.fn(),
      host = document.createElement('div');
    document.body.append(host);
    const focus = createEditorFocusBoundary(host, leave),
      view = createDocumentReferenceNodeView(wholeDocument, f.value, { registerFocusPortal: focus.registerPortal, readSourceDocumentId: () => null });
    host.append(view.dom);
    view.dom.focus();
    view.dom.dispatchEvent(new MouseEvent('mouseenter'));
    await vi.advanceTimersByTimeAsync(400);
    const popup = document.querySelector<HTMLElement>('.document-reference-preview');
    if (!popup) throw new Error('Preview is missing');
    popup.tabIndex = 0;
    popup.focus();
    expect(leave).not.toHaveBeenCalled();
    focus.destroy();
    view.destroy();
    expect(leave).not.toHaveBeenCalled();
    expect(document.querySelector('.document-reference-preview')).toBeNull();
  });
  it('英文界面显示英文标签与预览名称，不再出现中文', async () => {
    registerMessageCatalogs(EDITOR_MESSAGE_CATALOG);
    useLocalizationStore().setCurrentLocale('en-US');
    vi.useFakeTimers();
    const f = port();
    vi.mocked(f.value.resolve).mockResolvedValue({ ...presentation, title: null });
    const view = createDocumentReferenceNodeView(wholeDocument, f.value, fromSource);
    document.body.append(view.dom);
    expect(view.dom.textContent).toBe('Document');
    await vi.advanceTimersByTimeAsync(0);
    expect(view.dom.textContent).toBe('Document');
    vi.mocked(f.value.resolve).mockResolvedValue({ ...presentation, title: null, status: 'deleted' });
    f.changed.current();
    await vi.advanceTimersByTimeAsync(0);
    expect(view.dom.textContent).toBe('Deleted document');
    vi.mocked(f.value.resolve).mockResolvedValue({ ...presentation, title: null, status: 'outside_project' });
    f.changed.current();
    await vi.advanceTimersByTimeAsync(0);
    expect(view.dom.textContent).toBe('Document in another project');
    expect(view.dom.getAttribute('aria-label')).toBe('Document in another project');
    view.dom.dispatchEvent(new MouseEvent('mouseenter'));
    await vi.advanceTimersByTimeAsync(400);
    expect(document.querySelector('.document-reference-preview')?.getAttribute('aria-label')).toBe(
      'Document preview'
    );
    view.destroy();
  });
  it('切换界面语言时，已显示的通用标签随之重画；销毁后不再更新', async () => {
    registerMessageCatalogs(EDITOR_MESSAGE_CATALOG);
    const f = port();
    vi.mocked(f.value.resolve).mockResolvedValue({ ...presentation, title: null, status: 'deleted' });
    const view = createDocumentReferenceNodeView(wholeDocument, f.value, fromSource);
    document.body.append(view.dom);
    await vi.waitFor(() => expect(view.dom.textContent).toBe('文档已删除'));
    const store = useLocalizationStore();
    store.setCurrentLocale('en-US');
    await nextTick();
    expect(view.dom.textContent).toBe('Deleted document');
    expect(view.dom.getAttribute('aria-label')).toBe('Deleted document');
    store.setCurrentLocale('zh-CN');
    await nextTick();
    expect(view.dom.textContent).toBe('文档已删除');
    view.destroy();
    store.setCurrentLocale('en-US');
    await nextTick();
    expect(view.dom.textContent).toBe('文档已删除');
  });
  it('预览挂载失败时浮层里给可读提示，内部原因只交给日志', async () => {
    vi.useFakeTimers();
    const f = port(),
      failure = new Error('IPC channel workspace:preview rejected: SQLITE_BUSY');
    vi.mocked(f.value.mountPreview).mockRejectedValue(failure);
    const view = createDocumentReferenceNodeView(wholeDocument, f.value, fromSource);
    document.body.append(view.dom);
    view.dom.dispatchEvent(new MouseEvent('mouseenter'));
    await vi.advanceTimersByTimeAsync(400);
    const panel = document.querySelector('.document-reference-preview');
    expect(panel?.textContent).toBe('无法预览此文档，请稍后重试。');
    expect(panel?.textContent).not.toContain('SQLITE_BUSY');
    expect(f.value.report).toHaveBeenCalledWith(failure);
    view.destroy();
  });
  it('预览浮层已被关闭或被取消时，迟到的失败不再往里写提示', async () => {
    vi.useFakeTimers();
    const f = port();
    let fail: (reason: Error) => void = () => {};
    vi.mocked(f.value.mountPreview).mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          fail = reject;
        })
    );
    const view = createDocumentReferenceNodeView(wholeDocument, f.value, fromSource);
    document.body.append(view.dom);
    view.dom.dispatchEvent(new MouseEvent('mouseenter'));
    await vi.advanceTimersByTimeAsync(400);
    view.dom.dispatchEvent(new MouseEvent('mouseleave'));
    await vi.advanceTimersByTimeAsync(200);
    fail(new Error('late'));
    await vi.advanceTimersByTimeAsync(0);
    expect(document.querySelector('.document-reference-preview')).toBeNull();
    expect(f.value.report).not.toHaveBeenCalled();
    view.destroy();
  });
});

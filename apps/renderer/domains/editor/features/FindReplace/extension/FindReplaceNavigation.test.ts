// @vitest-environment jsdom

import { Editor, Extension, Node as TiptapNode } from '@tiptap/core';
import Document from '@tiptap/extension-document';
import Text from '@tiptap/extension-text';
import { createPinia, setActivePinia } from 'pinia';
import { NodeSelection } from 'prosemirror-state';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, type App } from 'vue';
import { nextFrame } from '@linnya/renderer-ui';
import { KeyboardListener } from '../../../extensions/keyboard/KeyboardListener';
import {
  createRenderVirtualizationPlugin,
  getRenderVirtualizationState,
  prepareInitialRenderVirtualizationState,
} from '../../RenderVirtualization/state/renderVirtualizationPlugin';
import {
  registerRootBlockRuntimeHandle,
  resetRootBlockRuntimeRegistry,
} from '../../RenderVirtualization/runtime/RootBlockRuntimeRegistry';
import { createFindReplaceExtension } from './FindReplaceExtension';
import { useFindReplaceStore } from '../store/useFindReplaceStore';
import FindReplacePanel from '../ui/FindReplacePanel.vue';
import { FloatingToolbarExtension } from '../../floating-toolbar/FloatingToolbarExtension';
import { commonTextSelectionProvider } from '../../floating-toolbar/providers/commonTextSelectionProvider';
import { registerCommonToolbarProvider } from '../../floating-toolbar/registry';
import { floatingToolbarService } from '../../floating-toolbar/service';

const editorHolder = vi.hoisted(() => ({
  current: null as Editor | null,
}));

vi.mock('@/shared/stores/ui', () => ({
  useUIStore: () => ({
    getEditor: () => editorHolder.current,
  }),
}));

vi.mock('../../../ui/useEditorLocalization', () => ({
  useEditorLocalization: () => ({
    editorMessage: (key: string) => ({
      'editor.findReplace.title': '查找和替换',
      'editor.findReplace.searchPlaceholder': '查找',
      'editor.findReplace.replacePlaceholder': '替换为',
      'editor.findReplace.previous': '上一个',
      'editor.findReplace.next': '下一个',
      'editor.findReplace.replaceCurrent': '替换当前匹配',
      'editor.findReplace.replaceAll': '替换全部匹配',
      'editor.findReplace.matchCase': '区分大小写',
      'editor.findReplace.wholeWord': '全字匹配',
      'editor.findReplace.regex': '正则表达式',
      'editor.findReplace.noMatches': '未找到匹配项',
      'editor.findReplace.readonlyMatch': '只读匹配',
    }[key] ?? key),
  }),
}));

const TestDocument = Document.extend({
  content: 'rootBlock+',
});

const TestRootBlock = TiptapNode.create({
  name: 'rootBlock',
  group: 'block',
  content: 'baseBlock | readonlyChartBlock',
  addAttributes() {
    return {
      id: { default: null },
    };
  },
  parseHTML() {
    return [{ tag: 'div[data-root-block]' }];
  },
  renderHTML({ node }) {
    return ['div', { 'data-root-block': 'true', 'data-id': node.attrs.id }, 0];
  },
});

const TestBaseBlock = TiptapNode.create({
  name: 'baseBlock',
  group: 'block',
  content: 'text*',
  parseHTML() {
    return [{ tag: 'p' }];
  },
  renderHTML() {
    return ['p', 0];
  },
});

const TestReadonlyChartBlock = TiptapNode.create({
  name: 'readonlyChartBlock',
  group: 'block',
  atom: true,
  selectable: true,
  addAttributes() {
    return {
      title: { default: '' },
    };
  },
  parseHTML() {
    return [{ tag: 'div[data-readonly-chart]' }];
  },
  renderHTML({ node }) {
    return ['div', { 'data-readonly-chart': 'true' }, String(node.attrs.title ?? '')];
  },
  renderText({ node }) {
    return String(node.attrs.title ?? '');
  },
});

// 模拟正文获焦时按 Enter 会用换行替换选中文本的真实编辑行为，用于检验焦点被抢走后的正文破坏风险。
const RealisticEnterInEditor = Extension.create({
  name: 'realisticEnterInEditor',
  addKeyboardShortcuts() {
    return {
      Enter: () => {
        const { state, dispatch } = this.editor.view;
        const { selection } = state;
        const tr = selection.empty
          ? state.tr.insertText('\n')
          : state.tr.deleteSelection().insertText('\n');
        dispatch(tr);
        return true;
      },
    };
  },
});

interface TestBlockSpec {
  id: string;
  kind?: 'text' | 'chart';
  text: string;
}

const cleanups: Array<() => void> = [];

async function createFindReplaceHarness(
  blocks: TestBlockSpec[],
  options: { virtualized?: boolean; withFloatingToolbar?: boolean } = {},
) {
  const pinia = createPinia();
  setActivePinia(pinia);
  const store = useFindReplaceStore();

  const shell = document.createElement('div');
  shell.className = 'editor-shell';
  document.body.append(shell);

  const editorHost = document.createElement('div');
  shell.append(editorHost);

  const panelHost = document.createElement('div');
  shell.append(panelHost);

  const extensions = [
    TestDocument,
    Text,
    TestRootBlock,
    TestBaseBlock,
    TestReadonlyChartBlock,
    RealisticEnterInEditor,
    KeyboardListener,
    createFindReplaceExtension(store),
  ];

  if (options.virtualized) {
    extensions.push(
      Extension.create({
        name: 'testRenderVirtualization',
        addProseMirrorPlugins() {
          return [createRenderVirtualizationPlugin()];
        },
      }),
    );
  }

  if (options.withFloatingToolbar) {
    registerCommonToolbarProvider(commonTextSelectionProvider);
    extensions.push(FloatingToolbarExtension);
  }

  const content = {
    type: 'doc',
    content: blocks.map((block) => ({
      type: 'rootBlock',
      attrs: { id: block.id },
      content: [
        block.kind === 'chart'
          ? { type: 'readonlyChartBlock', attrs: { title: block.text } }
          : {
              type: 'baseBlock',
              content: block.text ? [{ type: 'text', text: block.text }] : [],
            },
      ],
    })),
  };

  let resolveCreated!: () => void;
  const createdPromise = new Promise<void>((resolve) => {
    resolveCreated = resolve;
  });

  const editor = new Editor({
    element: editorHost,
    extensions,
    content,
    onCreate: () => {
      resolveCreated();
    },
    editorProps: {
      handleScrollToSelection: () => true,
    },
  });
  editorHolder.current = editor;
  await createdPromise;
  if (options.withFloatingToolbar) {
    vi.spyOn(editor.view, 'coordsAtPos').mockReturnValue({ top: 100, bottom: 120, left: 40, right: 60 });
  }

  const app: App = createApp({
    render: () => h(FindReplacePanel),
  });
  app.use(pinia);
  app.mount(panelHost);

  cleanups.push(() => {
    app.unmount();
    resetRootBlockRuntimeRegistry(editor);
    editor.destroy();
    editorHolder.current = null;
    floatingToolbarService.close();
    shell.remove();
  });

  return { editor, store, shell, panelHost };
}

async function flushNavigationFrame(): Promise<void> {
  await nextTick();
  await nextFrame();
  await Promise.resolve();
  await nextTick();
}

function dispatchEnterOnActiveElement(shiftKey = false): void {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement)) {
    throw new Error('缺少当前焦点元素');
  }
  active.dispatchEvent(
    new KeyboardEvent('keydown', {
      key: 'Enter',
      code: 'Enter',
      shiftKey,
      bubbles: true,
      cancelable: true,
    }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(Element.prototype, 'scrollIntoView', {
    value: vi.fn(),
    configurable: true,
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  while (cleanups.length > 0) {
    cleanups.pop()?.();
  }
});

describe('FindReplace 面板导航与焦点归属', () => {
  it('在查找框连按两次 Enter 后正文不变、焦点仍在查找框、当前匹配前进两处且高亮与滚动到位', async () => {
    const { editor, store, panelHost } = await createFindReplaceHarness([
      { id: 'b-1', text: '清晨记录潮位，午后再测一次潮位。' },
      { id: 'b-2', text: '晚间核对潮位并记录基线。' },
      { id: 'b-3', text: '次日复核潮位数据。' },
    ]);
    const initialText = editor.state.doc.textContent;
    const scrollIntoViewSpy = vi.spyOn(Element.prototype, 'scrollIntoView');

    store.showPanel();
    await nextTick();

    const searchInput = panelHost.querySelector<HTMLInputElement>('.find-replace-input');
    expect(searchInput).not.toBeNull();
    expect(document.activeElement).toBe(searchInput);

    editor.commands.search('潮位');
    await nextTick();
    expect(store.matchCount).toBe(4);
    expect(store.activeMatchIndex).toBe(0);

    // 在当前焦点元素连续按两次 Enter：第一次若把焦点拉回正文，第二次就会把正文中的匹配词替换成换行。
    const focusAfterEachEnter: Array<Element | null> = [];
    const matchIndicesAfterEachEnter: number[] = [];
    for (let step = 0; step < 2; step += 1) {
      dispatchEnterOnActiveElement(false);
      await flushNavigationFrame();
      focusAfterEachEnter.push(document.activeElement);
      matchIndicesAfterEachEnter.push(store.activeMatchIndex);
    }

    expect(editor.state.doc.textContent).toBe(initialText);
    expect(focusAfterEachEnter).toEqual([searchInput, searchInput]);
    expect(matchIndicesAfterEachEnter).toEqual([1, 2]);
    expect(editor.view.dom.querySelector('.find-replace-match-active')?.getAttribute('data-match-index')).toBe('2');
    expect(scrollIntoViewSpy).toHaveBeenCalled();
  });

  it('在查找框连按两次 Shift+Enter 后正文不变、焦点仍在查找框、当前匹配回退两处', async () => {
    const { editor, store, panelHost } = await createFindReplaceHarness([
      { id: 'b-1', text: '清晨记录潮位，午后再测一次潮位。' },
      { id: 'b-2', text: '晚间核对潮位并记录基线。' },
      { id: 'b-3', text: '次日复核潮位数据。' },
    ]);
    const initialText = editor.state.doc.textContent;

    store.showPanel();
    await nextTick();
    const searchInput = panelHost.querySelector<HTMLInputElement>('.find-replace-input');
    expect(document.activeElement).toBe(searchInput);

    editor.commands.search('潮位');
    editor.commands.setActiveMatchIndex(2);
    await nextTick();
    expect(store.activeMatchIndex).toBe(2);

    const focusAfterEachShiftEnter: Array<Element | null> = [];
    const matchIndicesAfterEachShiftEnter: number[] = [];
    for (let step = 0; step < 2; step += 1) {
      dispatchEnterOnActiveElement(true);
      await flushNavigationFrame();
      focusAfterEachShiftEnter.push(document.activeElement);
      matchIndicesAfterEachShiftEnter.push(store.activeMatchIndex);
    }

    expect(editor.state.doc.textContent).toBe(initialText);
    expect(focusAfterEachShiftEnter).toEqual([searchInput, searchInput]);
    expect(matchIndicesAfterEachShiftEnter).toEqual([1, 0]);
  });

  it('点击面板上一处和下一处按钮导航时焦点保持在查找框且正文不变', async () => {
    const { editor, store, panelHost } = await createFindReplaceHarness([
      { id: 'b-1', text: '第一处潮位与第二处潮位。' },
      { id: 'b-2', text: '第三处潮位。' },
    ]);
    const initialText = editor.state.doc.textContent;

    store.showPanel();
    await nextTick();
    const searchInput = panelHost.querySelector<HTMLInputElement>('.find-replace-input');
    const prevBtn = panelHost.querySelector<HTMLButtonElement>('button[aria-label="上一个"]');
    const nextBtn = panelHost.querySelector<HTMLButtonElement>('button[aria-label="下一个"]');
    expect(searchInput).not.toBeNull();
    expect(prevBtn).not.toBeNull();
    expect(nextBtn).not.toBeNull();

    editor.commands.search('潮位');
    await nextTick();
    expect(store.activeMatchIndex).toBe(0);

    nextBtn!.click();
    await flushNavigationFrame();
    expect(store.activeMatchIndex).toBe(1);
    expect(document.activeElement).toBe(searchInput);
    expect(editor.state.doc.textContent).toBe(initialText);

    prevBtn!.click();
    await flushNavigationFrame();
    expect(store.activeMatchIndex).toBe(0);
    expect(document.activeElement).toBe(searchInput);
    expect(editor.state.doc.textContent).toBe(initialText);
  });

  it('焦点在正文时按 Mod+G 与 Shift+Mod+G 导航会切换匹配并聚焦正文', async () => {
    const { editor, store } = await createFindReplaceHarness([
      { id: 'b-1', text: '第一处潮位与第二处潮位。' },
      { id: 'b-2', text: '第三处潮位。' },
    ]);

    store.showPanel();
    await nextTick();
    editor.commands.search('潮位');
    await nextTick();

    // 先把焦点放在正文外，再通过编辑器的 Mod+G / Shift+Mod+G 触发导航，验证正文会重新获焦。
    const focusSpy = vi.spyOn(editor.view, 'focus');
    const isMac = /Mac|iPod|iPhone|iPad/.test(navigator.platform);
    const modInit = isMac ? { metaKey: true } : { ctrlKey: true };

    editor.view.dom.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'g',
        code: 'KeyG',
        ...modInit,
        bubbles: true,
        cancelable: true,
      }),
    );
    await flushNavigationFrame();

    expect(store.activeMatchIndex).toBe(1);
    expect(focusSpy).toHaveBeenCalled();
    expect(document.activeElement).toBe(editor.view.dom);

    focusSpy.mockClear();
    editor.view.dom.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'g',
        code: 'KeyG',
        shiftKey: true,
        ...modInit,
        bubbles: true,
        cancelable: true,
      }),
    );
    await flushNavigationFrame();

    expect(store.activeMatchIndex).toBe(0);
    expect(focusSpy).toHaveBeenCalled();
    expect(document.activeElement).toBe(editor.view.dom);
  });

  it('面板导航到只读原子块匹配时保持焦点在查找框、选中对应块并滚动到位', async () => {
    const { editor, store, panelHost } = await createFindReplaceHarness([
      { id: 'b-1', text: '文本潮位说明' },
      { id: 'b-chart', kind: 'chart', text: '季度潮位曲线图' },
    ]);
    const scrollIntoViewSpy = vi.spyOn(Element.prototype, 'scrollIntoView');

    store.showPanel();
    await nextTick();
    const searchInput = panelHost.querySelector<HTMLInputElement>('.find-replace-input');
    editor.commands.search('潮位');
    await nextTick();
    expect(store.matchCount).toBe(2);
    expect(store.matches[1].replaceable).toBe(false);

    dispatchEnterOnActiveElement(false);
    await flushNavigationFrame();

    expect(store.activeMatchIndex).toBe(1);
    expect(document.activeElement).toBe(searchInput);
    expect(editor.state.selection).toBeInstanceOf(NodeSelection);
    expect(editor.view.dom.querySelector('.find-replace-match-active')?.getAttribute('data-match-index')).toBe('1');
    expect(scrollIntoViewSpy).toHaveBeenCalled();
  });

  it('长文虚拟化下从查找框导航到 placeholder 块时通过真实 editor 注册表水合并滚到位且不抢焦点', async () => {
    const { editor, store, panelHost } = await createFindReplaceHarness(
      [
        { id: 'b-1', text: '首屏潮位记录' },
        { id: 'b-far', text: '远端潮位记录' },
      ],
      { virtualized: true },
    );

    const virtualizedState = prepareInitialRenderVirtualizationState(editor.state, {
      enabled: true,
      initialHydratedBlockCount: 1,
    });
    editor.view.updateState(virtualizedState);

    // 模拟 b-far 初始处于 placeholder 壳状态，收到 hydrate meta 后再向真实 editor 的运行时注册表登记水合 DOM。
    const placeholderDom = document.createElement('div');
    placeholderDom.dataset.placeholder = 'true';
    placeholderDom.className = 'root-block-virtual-placeholder';
    const hydratedFarDom = document.createElement('div');
    hydratedFarDom.dataset.id = 'b-far';
    hydratedFarDom.dataset.placeholder = 'false';
    const farScrollSpy = vi.spyOn(hydratedFarDom, 'scrollIntoView');

    const originalNodeDOM = editor.view.nodeDOM.bind(editor.view);
    vi.spyOn(editor.view, 'nodeDOM').mockImplementation((pos) => {
      const node = editor.state.doc.nodeAt(pos);
      if (node?.type.name === 'rootBlock' && node.attrs.id === 'b-far') {
        const hydrated = getRenderVirtualizationState(editor.state)?.hydratedSet.has('b-far');
        return hydrated ? hydratedFarDom : placeholderDom;
      }
      return originalNodeDOM(pos);
    });

    const originalUpdate = editor.view.update.bind(editor.view);
    vi.spyOn(editor.view, 'update').mockImplementation((props) => {
      originalUpdate(props);
      if (getRenderVirtualizationState(editor.view.state)?.hydratedSet.has('b-far')) {
        registerRootBlockRuntimeHandle(
          {
            blockId: 'b-far',
            mode: 'hydrated',
            getDom: () => hydratedFarDom,
            getContentDom: () => hydratedFarDom,
            getChromeAnchor: () => hydratedFarDom,
            getPos: () => null,
            getRect: () => hydratedFarDom.getBoundingClientRect(),
            measure: () => 40,
          },
          editor,
        );
      }
    });

    store.showPanel();
    await nextTick();
    const searchInput = panelHost.querySelector<HTMLInputElement>('.find-replace-input');
    editor.commands.search('潮位');
    await nextTick();
    expect(store.matchCount).toBe(2);

    dispatchEnterOnActiveElement(false);
    await flushNavigationFrame();
    await flushNavigationFrame();

    expect(store.activeMatchIndex).toBe(1);
    expect(document.activeElement).toBe(searchInput);
    expect(getRenderVirtualizationState(editor.state)?.hydratedSet.has('b-far')).toBe(true);
    expect(editor.state.selection.from).toBe(store.matches[1].from);
    expect(editor.state.selection.to).toBe(store.matches[1].to);
    expect(farScrollSpy).toHaveBeenCalled();
  });

  it('查找跳转与替换不弹出选区格式工具条，Esc 关闭后无残留且焦点回到正文匹配词末尾', async () => {
    const { editor, store, panelHost } = await createFindReplaceHarness(
      [
        { id: 'b-1', text: '清晨记录潮位，午后再测一次潮位。' },
        { id: 'b-2', text: '傍晚复核潮位数据。' },
      ],
      { withFloatingToolbar: true },
    );

    editor.view.dom.focus();
    editor.commands.setTextSelection(4);
    store.showPanel();
    await nextTick();

    const [searchInput, replaceInput] = Array.from(
      panelHost.querySelectorAll<HTMLInputElement>('.find-replace-input'),
    );
    expect(searchInput).toBeDefined();
    expect(replaceInput).toBeDefined();
    expect(document.activeElement).toBe(searchInput);

    editor.commands.search('潮位');
    await nextTick();
    expect(store.matchCount).toBe(3);

    // 面板下一处 / 上一处导航期间不得弹出选区格式气泡。
    dispatchEnterOnActiveElement(false);
    await flushNavigationFrame();
    expect(store.activeMatchIndex).toBe(1);
    expect(floatingToolbarService.state.isOpen).toBe(false);

    dispatchEnterOnActiveElement(true);
    await flushNavigationFrame();
    expect(store.activeMatchIndex).toBe(0);
    expect(floatingToolbarService.state.isOpen).toBe(false);

    // 替换当前匹配后仍不弹出格式气泡；回到查找框按 Esc 后应关闭查找、不残留气泡、焦点回到正文当前匹配末尾且不保留选中。
    editor.commands.replaceCurrent('读数');
    await flushNavigationFrame();
    expect(floatingToolbarService.state.isOpen).toBe(false);

    const expectedEnd = store.currentMatch?.to;
    expect(typeof expectedEnd).toBe('number');

    searchInput.focus();
    searchInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await flushNavigationFrame();

    expect(store.isPanelVisible).toBe(false);
    expect(floatingToolbarService.state.isOpen).toBe(false);
    expect(document.activeElement).toBe(editor.view.dom);
    expect(editor.state.selection.empty).toBe(true);
    expect(editor.state.selection.from).toBe(expectedEnd);
    expect(editor.state.selection.to).toBe(expectedEnd);
  });

  it('无当前匹配时按 Esc 或点击关闭按钮关闭查找，焦点回到正文并恢复打开查找前的位置', async () => {
    const { editor, store, panelHost } = await createFindReplaceHarness(
      [{ id: 'b-1', text: '清晨记录潮位，午后再测一次潮位。' }],
      { withFloatingToolbar: true },
    );

    editor.view.dom.focus();
    editor.commands.setTextSelection(6);
    expect(editor.state.selection.from).toBe(6);

    store.showPanel();
    await nextTick();

    const searchInput = panelHost.querySelector<HTMLInputElement>('.find-replace-input');
    editor.commands.search('完全不存在的词');
    await nextTick();
    expect(store.matchCount).toBe(0);
    expect(store.currentMatch).toBeNull();

    searchInput!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await flushNavigationFrame();

    expect(store.isPanelVisible).toBe(false);
    expect(floatingToolbarService.state.isOpen).toBe(false);
    expect(document.activeElement).toBe(editor.view.dom);
    expect(editor.state.selection.empty).toBe(true);
    expect(editor.state.selection.from).toBe(6);
    expect(editor.state.selection.to).toBe(6);

    // 再次打开后通过面板关闭按钮关闭，同样应回到打开查找前的位置。
    editor.commands.setTextSelection(10);
    store.showPanel();
    await nextTick();
    const closeBtn = panelHost.querySelector<HTMLButtonElement>('.draggable-panel .close-btn');
    expect(closeBtn).not.toBeNull();
    closeBtn!.click();
    await flushNavigationFrame();

    expect(store.isPanelVisible).toBe(false);
    expect(document.activeElement).toBe(editor.view.dom);
    expect(editor.state.selection.empty).toBe(true);
    expect(editor.state.selection.from).toBe(10);
  });

  it('正文内按 Mod+G 跳转匹配也不弹出格式气泡，关闭查找后再主动划选可正常弹出格式气泡', async () => {
    const { editor, store } = await createFindReplaceHarness(
      [{ id: 'b-1', text: '清晨记录潮位，午后再测一次潮位。' }],
      { withFloatingToolbar: true },
    );

    editor.view.dom.focus();
    editor.commands.setTextSelection(2);
    store.showPanel();
    await nextTick();
    editor.commands.search('潮位');
    await nextTick();

    const isMac = /Mac|iPod|iPhone|iPad/.test(navigator.platform);
    const modInit = isMac ? { metaKey: true } : { ctrlKey: true };
    editor.view.dom.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'g', code: 'KeyG', ...modInit, bubbles: true, cancelable: true }),
    );
    await flushNavigationFrame();

    expect(store.activeMatchIndex).toBe(1);
    expect(document.activeElement).toBe(editor.view.dom);
    expect(floatingToolbarService.state.isOpen).toBe(false);

    // 正文内按 Esc 关闭查找后，光标应收在当前匹配末尾、不留选区且不弹气泡。
    const expectedEnd = store.currentMatch!.to;
    editor.view.dom.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }),
    );
    await flushNavigationFrame();

    expect(store.isPanelVisible).toBe(false);
    expect(editor.state.selection.empty).toBe(true);
    expect(editor.state.selection.from).toBe(expectedEnd);
    expect(floatingToolbarService.state.isOpen).toBe(false);

    // 之后用户在已聚焦正文中主动划选文本，选区格式气泡应恢复正常弹出。
    editor.commands.setTextSelection({ from: 2, to: 6 });
    await nextTick();
    expect(floatingToolbarService.state.isOpen).toBe(true);
  });
});

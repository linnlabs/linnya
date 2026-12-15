// @vitest-environment jsdom

import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, defineAsyncComponent, h, nextTick, ref, watch, type App } from 'vue';
import { nextFrame } from '@linnya/renderer-ui';
import { useFindReplaceStore } from '../store/useFindReplaceStore';
import FindReplacePanel from './FindReplacePanel.vue';

const mockEditorState = vi.hoisted(() => ({
  dom: document.createElement('div'),
  search: vi.fn(),
  findNext: vi.fn(),
  findPrev: vi.fn(),
  replaceCurrent: vi.fn(),
  replaceAll: vi.fn(),
  clearSearch: vi.fn(),
}));

vi.mock('@/shared/stores/ui', () => ({
  useUIStore: () => ({
    getEditor: () => ({
      view: { dom: mockEditorState.dom },
      commands: {
        search: mockEditorState.search,
        findNext: mockEditorState.findNext,
        findPrev: mockEditorState.findPrev,
        replaceCurrent: mockEditorState.replaceCurrent,
        replaceAll: mockEditorState.replaceAll,
        clearSearch: mockEditorState.clearSearch,
      },
    }),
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

const cleanups: Array<() => void> = [];

function stubPanelLayoutSize(panelWidth: number, panelHeight: number): void {
  const originalOffsetWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth');
  const originalOffsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');

  // jsdom 不执行 CSS 布局，按可见态提供实测面板尺寸以还原首次挂载时的自适应定位。
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
    configurable: true,
    get() {
      if (this instanceof HTMLElement && this.classList.contains('draggable-panel')) {
        return this.style.display === 'none' ? 0 : panelWidth;
      }
      return originalOffsetWidth?.get ? originalOffsetWidth.get.call(this) : 0;
    },
  });
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get() {
      if (this instanceof HTMLElement && this.classList.contains('draggable-panel')) {
        return this.style.display === 'none' ? 0 : panelHeight;
      }
      return originalOffsetHeight?.get ? originalOffsetHeight.get.call(this) : 0;
    },
  });

  cleanups.push(() => {
    if (originalOffsetWidth) {
      Object.defineProperty(HTMLElement.prototype, 'offsetWidth', originalOffsetWidth);
    } else {
      delete (HTMLElement.prototype as { offsetWidth?: number }).offsetWidth;
    }
    if (originalOffsetHeight) {
      Object.defineProperty(HTMLElement.prototype, 'offsetHeight', originalOffsetHeight);
    } else {
      delete (HTMLElement.prototype as { offsetHeight?: number }).offsetHeight;
    }
  });
}

function mountLazyFindReplaceHost() {
  const pinia = createPinia();
  setActivePinia(pinia);
  const store = useFindReplaceStore();

  const shell = document.createElement('div');
  shell.className = 'editor-shell';
  shell.getBoundingClientRect = () => ({
    x: 256,
    y: 44,
    left: 256,
    top: 44,
    width: 1144,
    height: 856,
    right: 1400,
    bottom: 900,
    toJSON: () => ({}),
  });
  document.body.append(shell);

  const editorBody = mockEditorState.dom;
  editorBody.className = 'ProseMirror';
  editorBody.tabIndex = 0;
  editorBody.setAttribute('contenteditable', 'true');
  editorBody.textContent = '清晨记录潮位，午后再测一次潮位。第二次采样。';
  shell.append(editorBody);

  const host = document.createElement('div');
  document.body.append(host);

  // 还原全局弹窗容器的按需懒加载：首次打开前组件尚未挂载，showPanel 之后异步挂载。
  const LazyFindReplacePanel = defineAsyncComponent(() => Promise.resolve(FindReplacePanel));
  const app: App = createApp({
    setup() {
      const hasOpened = ref(false);
      watch(
        () => store.isPanelVisible,
        (visible) => {
          if (visible) hasOpened.value = true;
        },
        { immediate: true },
      );
      return () => (hasOpened.value ? h(LazyFindReplacePanel) : null);
    },
  });
  app.use(pinia);
  app.mount(host);

  cleanups.push(() => {
    app.unmount();
    host.remove();
    shell.remove();
  });

  return { store, host, shell, editorBody };
}

async function waitForPanelMounted(host: HTMLElement): Promise<HTMLElement> {
  for (let i = 0; i < 10; i += 1) {
    await nextTick();
    const panel = host.querySelector<HTMLElement>('.draggable-panel');
    if (panel) return panel;
  }
  throw new Error('FindReplacePanel 未挂载');
}

function typeIntoActiveElement(text: string): void {
  const active = document.activeElement;
  if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) {
    active.value += text;
    active.dispatchEvent(new Event('input', { bubbles: true }));
    return;
  }
  if (active instanceof HTMLElement && active.isContentEditable) {
    active.textContent = `${active.textContent ?? ''}${text}`;
    active.dispatchEvent(new Event('input', { bubbles: true }));
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1400 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 });
});

afterEach(() => {
  vi.useRealTimers();
  while (cleanups.length > 0) {
    cleanups.pop()?.();
  }
});

async function clickLabelLikeBrowser(
  label: HTMLLabelElement,
  target: HTMLElement,
  input: HTMLInputElement,
): Promise<void> {
  // 还原真实 Chromium 在 label 点击冒泡与默认激活 input 之间执行微任务刷新的时序：
  // 若外层容器也绑了 @click 翻转同一状态，微任务会先把 input.checked 改掉，随后 label 激活 input 又会翻回原值。
  const interceptDefault = (event: MouseEvent) => {
    if (event.target !== input) {
      event.preventDefault();
    }
  };
  label.addEventListener('click', interceptDefault);
  try {
    target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    await nextTick();
    input.click();
    await nextTick();
  } finally {
    label.removeEventListener('click', interceptDefault);
  }
}

describe('FindReplacePanel 首次打开与选项交互', () => {
  it('首次懒加载打开后焦点立即进入查找框，直接输入不会改写正文', async () => {
    vi.useFakeTimers();
    const { store, host, editorBody } = mountLazyFindReplaceHost();
    editorBody.focus();
    expect(document.activeElement).toBe(editorBody);

    store.showPanel();
    await waitForPanelMounted(host);
    await nextTick();

    const searchInput = host.querySelector<HTMLInputElement>('.find-replace-input');
    expect(searchInput).not.toBeNull();
    expect(document.activeElement).toBe(searchInput);

    typeIntoActiveElement('目标词');
    await nextTick();
    vi.advanceTimersByTime(160);

    expect(searchInput?.value).toBe('目标词');
    expect(editorBody.textContent).toBe('清晨记录潮位，午后再测一次潮位。第二次采样。');
    expect(mockEditorState.search).toHaveBeenCalledWith('目标词', {
      matchCase: false,
      wholeWord: false,
      useRegex: false,
    });
  });

  it('首次懒加载打开时按真实宽度定位，整个面板与关闭按钮留在窗口内', async () => {
    stubPanelLayoutSize(417, 160);
    const { store, host } = mountLazyFindReplaceHost();

    store.showPanel();
    const panel = await waitForPanelMounted(host);
    await nextTick();
    await nextFrame();
    await nextTick();

    const left = Number.parseFloat(panel.style.left);
    const right = left + 417;
    expect(left).toBe(959);
    expect(left).toBeGreaterThanOrEqual(0);
    expect(right).toBeLessThanOrEqual(1400);
  });

  it('文档在左栏且外层同名时，查找面板留在正文滚动区域内', async () => {
    stubPanelLayoutSize(417, 160);
    const { store, host, shell } = mountLazyFindReplaceHost();
    const outer = document.createElement('div');
    outer.className = 'editor-shell';
    outer.getBoundingClientRect = () => new DOMRect(260, 36, 1180, 864);
    shell.getBoundingClientRect = () => new DOMRect(260, 36, 660, 864);
    document.body.append(outer);
    outer.append(shell);
    cleanups.push(() => outer.remove());

    store.showPanel();
    const panel = await waitForPanelMounted(host);
    await nextTick();
    await nextFrame();
    const left = Number.parseFloat(panel.style.left);
    expect(left).toBeGreaterThanOrEqual(shell.getBoundingClientRect().left);
    expect(left + panel.offsetWidth).toBeLessThanOrEqual(shell.getBoundingClientRect().right);
  });

  it('鼠标点击区分大小写、全字匹配和正则表达式的标签与方框都能切换选中，且输入搜索词后不被重置', async () => {
    vi.useFakeTimers();
    const { store, host } = mountLazyFindReplaceHost();

    store.showPanel();
    await waitForPanelMounted(host);
    await nextTick();

    const labels = Array.from(host.querySelectorAll<HTMLLabelElement>('.find-replace-options label.checkbox-item'));
    const inputs = Array.from(host.querySelectorAll<HTMLInputElement>('.find-replace-options input[type="checkbox"]'));
    const indicators = Array.from(host.querySelectorAll<HTMLElement>('.find-replace-options .checkbox-custom'));
    const labelTexts = Array.from(host.querySelectorAll<HTMLElement>('.find-replace-options .label-content'));

    expect(labels).toHaveLength(3);
    expect(inputs).toHaveLength(3);

    // 顺次点击三个选项的文字标签，每个选项都应稳定切换为选中。
    for (let i = 0; i < 3; i += 1) {
      await clickLabelLikeBrowser(labels[i], labelTexts[i], inputs[i]);
      expect(inputs[i].checked).toBe(true);
    }

    expect(store.matchCase).toBe(true);
    expect(store.wholeWord).toBe(true);
    expect(store.useRegex).toBe(true);

    // 点击第一个选项的复选方框可取消选中，再点一次恢复选中。
    await clickLabelLikeBrowser(labels[0], indicators[0], inputs[0]);
    expect(inputs[0].checked).toBe(false);
    expect(store.matchCase).toBe(false);

    await clickLabelLikeBrowser(labels[0], indicators[0], inputs[0]);
    expect(inputs[0].checked).toBe(true);
    expect(store.matchCase).toBe(true);

    // 勾选选项后再输入查找词与替换词，选项应保持勾选并传入搜索命令。
    const [searchInput, replaceInput] = Array.from(host.querySelectorAll<HTMLInputElement>('.find-replace-input'));
    searchInput.value = '潮位';
    searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    replaceInput.value = '水位';
    replaceInput.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();
    vi.advanceTimersByTime(160);
    await nextTick();

    expect(inputs.map(input => input.checked)).toEqual([true, true, true]);
    expect(mockEditorState.search).toHaveBeenLastCalledWith('潮位', {
      matchCase: true,
      wholeWord: true,
      useRegex: true,
    });
  });

  it('关闭后重新打开以及面板保持打开时再次唤起查找，焦点都能回到查找框', async () => {
    const { store, host, editorBody } = mountLazyFindReplaceHost();
    editorBody.focus();

    store.showPanel();
    await waitForPanelMounted(host);
    await nextTick();
    const searchInput = host.querySelector<HTMLInputElement>('.find-replace-input');
    expect(document.activeElement).toBe(searchInput);

    // 面板保持打开时用户点回正文，再按快捷键唤起查找仍应把焦点拉回查找框。
    editorBody.focus();
    expect(document.activeElement).toBe(editorBody);
    store.showPanel();
    await nextTick();
    expect(document.activeElement).toBe(searchInput);

    // 关闭面板清理搜索后再次打开，焦点仍落回查找框。
    store.hidePanel();
    await nextTick();
    expect(mockEditorState.clearSearch).toHaveBeenCalledTimes(1);

    editorBody.focus();
    store.showPanel();
    await nextTick();
    expect(document.activeElement).toBe(searchInput);
  });

  it('查找面板内按 Enter、Shift+Enter 或点上下按钮时以不聚焦正文模式导航并保持焦点在查找框', async () => {
    const { store, host, editorBody } = mountLazyFindReplaceHost();
    store.setMatches([
      { from: 1, to: 3, text: '潮位', editorType: 'main' },
      { from: 8, to: 10, text: '潮位', editorType: 'main' },
    ]);
    store.showPanel();
    await waitForPanelMounted(host);
    await nextTick();

    const searchInput = host.querySelector<HTMLInputElement>('.find-replace-input');
    const prevButton = host.querySelector<HTMLButtonElement>('button[aria-label="上一个"]');
    const nextButton = host.querySelector<HTMLButtonElement>('button[aria-label="下一个"]');
    expect(searchInput).not.toBeNull();
    expect(prevButton).not.toBeNull();
    expect(nextButton).not.toBeNull();
    expect(document.activeElement).toBe(searchInput);

    // 拼音选字时的回车和 Esc 归输入法：不跳匹配，也不关面板。
    searchInput!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true }));
    searchInput!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true, cancelable: true }));
    expect(mockEditorState.findNext).not.toHaveBeenCalled();
    expect(store.isPanelVisible).toBe(true);

    searchInput!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(mockEditorState.findNext).toHaveBeenLastCalledWith({ focus: false });
    expect(document.activeElement).toBe(searchInput);

    searchInput!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true, cancelable: true }));
    expect(mockEditorState.findPrev).toHaveBeenLastCalledWith({ focus: false });
    expect(document.activeElement).toBe(searchInput);

    // 即使焦点先前在正文，点面板上下按钮后也会保持不抢焦点回正文并收回焦点到查找框。
    editorBody.focus();
    expect(document.activeElement).toBe(editorBody);
    expect(nextButton!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))).toBe(false);
    nextButton!.click();
    expect(mockEditorState.findNext).toHaveBeenLastCalledWith({ focus: false });
    expect(document.activeElement).toBe(searchInput);

    expect(prevButton!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))).toBe(false);
    prevButton!.click();
    expect(mockEditorState.findPrev).toHaveBeenLastCalledWith({ focus: false });
    expect(document.activeElement).toBe(searchInput);
  });
});

// @vitest-environment jsdom

import { createApp, defineComponent, h, nextTick, type App } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

vi.mock('@/domains/editor/ui/EditorCommandBar.vue', () => ({
  default: defineComponent({ name: 'EditorCommandBarStub', render: () => h('div', { class: 'linnya-command-bar' }) }),
}));
vi.mock('@/domains/editor/ui/EditorCommandBarToggle.vue', () => ({
  default: defineComponent({ name: 'EditorCommandBarToggleStub', render: () => h('button', { class: 'editor-command-bar-toggle' }, 'Aa') }),
}));
vi.mock('@/domains/editor/features/outline/OutlineSidebar.vue', () => ({
  default: defineComponent({ name: 'OutlineSidebarStub', render: () => null }),
}));
vi.mock('@/domains/editor/features/outline/OutlineToggleButton.vue', () => ({
  default: defineComponent({ name: 'OutlineToggleButtonStub', render: () => null }),
}));
vi.mock('@/domains/editor/features/command-bar-dock', () => ({
  useCommandBarDockMorph: vi.fn(),
}));
vi.mock('./DocumentSurface.vue', () => ({
  default: defineComponent({ name: 'DocumentSurfaceStub', render: () => h('div', { class: 'document-surface' }) }),
}));

import { useLayoutStore } from '@/app/layout/store/layoutStore';
import { useEditorDocumentSettingsStore } from '@/domains/editor/features/DocumentSettings';
import DocumentPane from './DocumentPane.vue';

const resizeCallbacks = new Map<Element, ResizeObserverCallback>();

class MockResizeObserver {
  private readonly callback: ResizeObserverCallback;
  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
  }
  observe(target: Element): void {
    resizeCallbacks.set(target, this.callback);
    this.callback([], this as unknown as ResizeObserver);
  }
  unobserve(target: Element): void {
    resizeCallbacks.delete(target);
  }
  disconnect(): void {
    for (const [el, cb] of resizeCallbacks.entries()) {
      if (cb === this.callback) resizeCallbacks.delete(el);
    }
  }
}

function setOffsetHeight(element: Element | null, height: number): void {
  if (!element) throw new Error('Expected element to set offsetHeight');
  Object.defineProperty(element, 'offsetHeight', { configurable: true, get: () => height });
  const cb = resizeCallbacks.get(element);
  if (cb) cb([], {} as ResizeObserver);
}

describe('DocumentPane 底部浮层预留空间', () => {
  let app: App | null = null;

  beforeEach(() => {
    resizeCallbacks.clear();
    vi.stubGlobal('ResizeObserver', MockResizeObserver);
  });

  afterEach(() => {
    app?.unmount();
    app = null;
    document.body.replaceChildren();
    vi.unstubAllGlobals();
  });

  it('格式栏收起为右下角胶囊与字数区时，仍按实测高度向底部浮条提供预留空间，避免遮挡修订工具条按钮', async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const layoutStore = useLayoutStore();
    const editorSettings = useEditorDocumentSettingsStore();

    layoutStore.state.activeDocument = {
      id: 'doc-1',
      type: 'editor',
      projectId: 'proj-1',
    };
    editorSettings.menuBarVisible = false;
    editorSettings.characterCountVisible = true;

    const host = document.createElement('div');
    document.body.append(host);
    app = createApp(DocumentPane);
    app.use(pinia);
    app.mount(host);
    await nextTick();

    const body = host.querySelector<HTMLElement>('.document-pane__body');
    const footerEnd = host.querySelector<HTMLElement>('.document-pane__footer-end');
    expect(body).not.toBeNull();
    expect(footerEnd).not.toBeNull();
    expect(host.querySelector('.document-pane__command-bar')).toBeNull();

    setOffsetHeight(footerEnd, 32);
    await nextTick();

    // 收起态没有居中命令条，但右下底栏存在，必须写入实测高度供 --document-pane-bottom-reserve 使用。
    expect(body?.style.getPropertyValue('--document-pane-bottom-dock-height')).toBe('32px');
    // 同一个高度也交给布局状态，文档栏之外的全局通知条靠它叠到底栏上方。
    expect(layoutStore.documentPaneBottomDockHeight).toBe(32);

    // 展开居中命令条后，取居中命令条与右下底栏两者中的较高值。
    editorSettings.menuBarVisible = true;
    await nextTick();
    const commandBar = host.querySelector<HTMLElement>('.document-pane__command-bar');
    expect(commandBar).not.toBeNull();
    setOffsetHeight(commandBar, 40);
    await nextTick();
    expect(body?.style.getPropertyValue('--document-pane-bottom-dock-height')).toBe('40px');

    // 切到非 Markdown 插件文档时，不再挂载底栏，预留高度归零。
    layoutStore.state.activeDocument = {
      id: 'slides-1',
      type: 'slides',
      projectId: 'proj-1',
    };
    await nextTick();
    expect(host.querySelector('.document-pane__footer-end')).toBeNull();
    expect(body?.style.getPropertyValue('--document-pane-bottom-dock-height')).toBe('0px');

    // 校验样式表把 .document-pane__footer-end 纳入 --document-pane-bottom-reserve 的触发条件。
    const css = readFileSync(
      resolve(__dirname, '../styles/components/DocumentPane.css'),
      'utf8',
    );
    expect(css).toContain('.document-pane__footer-end');
    expect(css).toMatch(
      /\.document-pane__body:has\([^)]*\.document-pane__footer-end[^)]*\)\s*\{[^}]*--document-pane-bottom-reserve/s,
    );
  });

  it('右侧浮层评论列表打开时经 --document-pane-right-reserve 通知底部修订条避让并在余宽内居中', () => {
    const paneCss = readFileSync(
      resolve(__dirname, '../styles/components/DocumentPane.css'),
      'utf8',
    );
    const toolbarCss = readFileSync(
      resolve(__dirname, '../../../domains/editor/styles/features/revision/RevisionGlobalToolbar.css'),
      'utf8',
    );
    expect(paneCss).toContain('--document-pane-right-reserve: 0px;');
    expect(paneCss).toMatch(
      /\.document-pane:has\([^)]*\.document-pane__comments--overlay[^)]*\)[^{]*\.document-pane__body\s*\{[^}]*--document-pane-right-reserve/s,
    );
    expect(toolbarCss).toContain('right: var(--document-pane-right-reserve, 0px);');
    expect(toolbarCss).toContain('container-type: inline-size;');
    expect(toolbarCss).toMatch(/@container\s*\(max-width:/);
  });
});

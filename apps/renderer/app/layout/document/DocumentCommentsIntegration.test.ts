// @vitest-environment jsdom

import { computed, createApp, defineComponent, h, nextTick, ref, type App } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DocumentCommentThread } from '@app/schemas';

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
import HeaderCommentsButton from '@/app/layout/AppHeader/HeaderCommentsButton.vue';
import HeaderPane from '@/app/layout/AppHeader/HeaderPane.vue';
import {
  registerDocumentComments,
  useCommentsViewStore,
  type DocumentCommentsController,
} from '@/domains/comments';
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

function setOffsetWidth(element: Element | null, width: number): void {
  if (!element) throw new Error('Expected element to set offsetWidth');
  Object.defineProperty(element, 'offsetWidth', { configurable: true, get: () => width });
  const cb = resizeCallbacks.get(element);
  if (cb) cb([], {} as ResizeObserver);
}

const NOW = new Date('2026-12-22T14:00:00+08:00').getTime();

function makeThread(
  id: string,
  overrides: Partial<DocumentCommentThread> = {},
): DocumentCommentThread {
  return {
    id,
    author: { kind: 'user' },
    body: `评论正文 ${id}`,
    createdAt: NOW - 300_000,
    target: {
      part: `part-${id}`,
      quote: { start: 0, text: `原文 ${id}`, before: '', after: '' },
      label: `段落 ${id}`,
      excerpt: `原文 ${id}`,
    },
    anchor: 'current',
    resolvedAt: null,
    replies: [],
    ...overrides,
  };
}

function createFakeController(
  documentId: string,
  initialThreads: readonly DocumentCommentThread[],
) {
  const threadsRef = ref<DocumentCommentThread[]>([...initialThreads]);
  const activeThreadId = ref<string | null>(null);
  const reveal = vi.fn(async (_threadId: string) => true);

  const controller: DocumentCommentsController = {
    documentId,
    loadState: computed(() => 'ready' as const),
    threads: computed(() => threadsRef.value),
    activeThreadId,
    create: vi.fn(async () => ({ ok: true as const })),
    reply: vi.fn(async () => ({ ok: true as const })),
    edit: vi.fn(async () => ({ ok: true as const })),
    remove: vi.fn(async () => ({ ok: true as const })),
    restore: vi.fn(async () => ({ ok: true as const })),
    setResolved: vi.fn(async (threadIds: readonly string[], resolved: boolean) => {
      const idSet = new Set(threadIds);
      threadsRef.value = threadsRef.value.map(thread =>
        idSet.has(thread.id) ? { ...thread, resolvedAt: resolved ? NOW : null } : thread,
      );
      return { ok: true as const };
    }),
    whenSaved: async () => true,
    reveal,
  };

  return { controller, threadsRef, activeThreadId, reveal };
}

async function flush(): Promise<void> {
  await new Promise<void>(resolve => setTimeout(resolve, 0));
  await nextTick();
}

describe('顶栏评论入口与 DocumentPane 右侧评论列表集成', () => {
  let app: App | null = null;
  const cleanups: (() => void)[] = [];

  beforeEach(() => {
    resizeCallbacks.clear();
    vi.stubGlobal('ResizeObserver', MockResizeObserver);
  });

  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()?.();
    app?.unmount();
    app = null;
    document.body.replaceChildren();
    vi.unstubAllGlobals();
  });

  function mountShell() {
    const pinia = createPinia();
    setActivePinia(pinia);
    const layoutStore = useLayoutStore();
    const commentsView = useCommentsViewStore();
    const host = document.createElement('div');
    document.body.append(host);

    const Shell = defineComponent({
      setup() {
        return () =>
          h('div', { class: 'test-shell' }, [
            h(HeaderCommentsButton),
            h(DocumentPane),
          ]);
      },
    });

    app = createApp(Shell).use(pinia);
    app.mount(host);
    return { host, layoutStore, commentsView };
  }

  it('无接口不出现入口；条数随解决/重开与 99+ 变化；换文档保持打开并切换内容，无接口隐藏、换回重现', async () => {
    const { host, layoutStore, commentsView } = mountShell();
    layoutStore.state.activeDocument = { id: 'doc-none', type: 'editor', projectId: 'p1' };
    await flush();

    // 未登记接口时不显示顶栏按钮，即使 listOpen=true 也不占右侧列表位。
    expect(host.querySelector('.header-comments-button')).toBeNull();
    commentsView.setListOpen(true);
    await flush();
    expect(host.querySelector('.document-pane__comments')).toBeNull();

    // 登记 doc-a（2 条未解决、1 条已解决）并切到 doc-a。
    const docA = createFakeController('doc-a', [
      makeThread('a1'),
      makeThread('a2'),
      makeThread('a3', { resolvedAt: NOW - 10_000 }),
    ]);
    cleanups.push(registerDocumentComments(docA.controller));
    const docB = createFakeController('doc-b', [
      ...Array.from({ length: 100 }, (_, i) => makeThread(`b-${i + 1}`)),
    ]);
    cleanups.push(registerDocumentComments(docB.controller));

    commentsView.setListOpen(false);
    layoutStore.state.activeDocument = { id: 'doc-a', type: 'editor', projectId: 'p1' };
    await flush();

    const btn = host.querySelector<HTMLButtonElement>('.header-comments-button')!;
    expect(btn).toBeTruthy();
    expect(btn.querySelector('.header-comments-button__count')?.textContent?.trim()).toBe('2');
    expect(btn.getAttribute('aria-label')).toBe('评论，2 条未解决');
    expect(btn.getAttribute('aria-pressed')).toBe('false');

    // 打开列表。
    btn.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    await flush();
    expect(commentsView.listOpen).toBe(true);
    expect(btn.getAttribute('aria-pressed')).toBe('true');
    expect(host.querySelectorAll('.comment-list__item').length).toBe(2);

    // 解决 1 条 -> 条数变 1；再解决最后 1 条 -> 0 条时不显示数字。
    await docA.controller.setResolved(['a1'], true);
    await flush();
    expect(btn.querySelector('.header-comments-button__count')?.textContent?.trim()).toBe('1');
    expect(btn.getAttribute('aria-label')).toBe('评论，1 条未解决');

    await docA.controller.setResolved(['a2'], true);
    await flush();
    expect(btn.querySelector('.header-comments-button__count')).toBeNull();
    expect(btn.getAttribute('aria-label')).toBe('评论');

    // 重新打开 1 条 -> 条数恢复为 1。
    await docA.controller.setResolved(['a2'], false);
    await flush();
    expect(btn.querySelector('.header-comments-button__count')?.textContent?.trim()).toBe('1');

    // 切到同为 editor 的 doc-b，即使旧接口先注销、新接口尚未登记，按钮与列表也保持挂载不闪烁。
    const unregisterDocA = cleanups[0]!;
    const unregisterDocB = cleanups[1]!;
    unregisterDocB();
    unregisterDocA();
    layoutStore.state.activeDocument = { id: 'doc-b', type: 'editor', projectId: 'p1' };
    await flush();
    expect(host.querySelector('.header-comments-button')).not.toBeNull();
    expect(host.querySelector('.document-pane__comments')).not.toBeNull();
    expect(
      host.querySelector('.document-pane__comments')?.classList.contains('document-comments-panel-leave-active'),
    ).toBe(false);

    // 新文档接口登记后立即替换为 doc-b 内容、角标显示 99+。
    cleanups.push(registerDocumentComments(docB.controller));
    await flush();
    expect(host.querySelector('.document-pane__comments')).not.toBeNull();
    expect(btn.querySelector('.header-comments-button__count')?.textContent?.trim()).toBe('99+');
    expect(btn.getAttribute('aria-label')).toBe('评论，100 条未解决');
    expect(host.querySelector('.comment-list__item')?.getAttribute('data-thread-id')).toBe('b-1');

    // 切到无接口且不支持评论的 slides 文档：按钮与列表立即同步收起，不播离场动画。
    layoutStore.state.activeDocument = { id: 'doc-none', type: 'slides', projectId: 'p1' };
    await flush();
    expect(host.querySelector('.header-comments-button')).toBeNull();
    expect(host.querySelector('.document-pane__comments')).toBeNull();

    // 切回支持评论的 doc-a：列表立即恢复，不重播打开动画。
    cleanups.push(registerDocumentComments(docA.controller));
    layoutStore.state.activeDocument = { id: 'doc-a', type: 'editor', projectId: 'p1' };
    await flush();
    const restoredPanel = host.querySelector('.document-pane__comments');
    expect(restoredPanel).not.toBeNull();
    expect(restoredPanel?.classList.contains('document-comments-panel-enter-active')).toBe(false);
    expect(host.querySelector('.comment-list__item')?.getAttribute('data-thread-id')).toBe('a2');
  });

  it('窄窗格改为浮层盖在正文右侧，变宽后恢复并排；显示方式菜单切换 commentsViewStore.display', async () => {
    const { host, layoutStore, commentsView } = mountShell();
    const doc = createFakeController('doc-narrow', [makeThread('n1')]);
    cleanups.push(registerDocumentComments(doc.controller));
    layoutStore.state.activeDocument = { id: 'doc-narrow', type: 'editor', projectId: 'p1' };
    commentsView.setListOpen(true);
    await flush();

    const pane = host.querySelector<HTMLElement>('.document-pane')!;
    const commentsCol = host.querySelector<HTMLElement>('.document-pane__comments')!;

    // 700px < 480 + 344 -> 浮层覆盖。
    setOffsetWidth(pane, 700);
    await nextTick();
    expect(commentsCol.classList.contains('document-pane__comments--overlay')).toBe(true);

    // 960px >= 480 + 344 -> 回到并排。
    setOffsetWidth(pane, 960);
    await nextTick();
    expect(commentsCol.classList.contains('document-pane__comments--overlay')).toBe(false);

    // 打开显示方式菜单（眼睛图标），选中“只留图标”。
    const eyeBtn = host.querySelector<HTMLButtonElement>('button[aria-label="内容旁的显示方式"]')!;
    expect(eyeBtn).toBeTruthy();
    eyeBtn.click();
    await flush();

    const menuItems = [...document.querySelectorAll<HTMLElement>('.comment-display-menu__portal [role="menuitem"]')];
    expect(menuItems.map(el => el.textContent?.trim())).toEqual(['展开卡片', '只留图标', '全部隐藏']);
    menuItems[1]!.click();
    await flush();
    expect(commentsView.display).toBe('icons');
  });

  it('顶栏按钮鼠标按下不抢编辑器焦点；键盘打开焦点进列表，无展开评论时按 Esc 关闭并还回焦点', async () => {
    const { host, layoutStore, commentsView } = mountShell();
    const doc = createFakeController('doc-kbd', [makeThread('k1')]);
    cleanups.push(registerDocumentComments(doc.controller));
    layoutStore.state.activeDocument = { id: 'doc-kbd', type: 'editor', projectId: 'p1' };
    await flush();

    const headerBtn = host.querySelector<HTMLButtonElement>('.header-comments-button')!;
    const mouseDown = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    headerBtn.dispatchEvent(mouseDown);
    expect(mouseDown.defaultPrevented).toBe(true);

    headerBtn.focus();
    headerBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
    await flush();

    expect(commentsView.listOpen).toBe(true);
    const listAside = host.querySelector<HTMLElement>('aside.comment-list')!;
    expect(document.activeElement).toBe(listAside);

    // 按 Esc（无展开讨论）关闭列表，焦点回到顶栏评论按钮。
    listAside.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await flush();
    expect(commentsView.listOpen).toBe(false);
    expect(document.activeElement).toBe(headerBtn);
  });

  it('外部选中已解决讨论时自动切页并用 nearest 滚入；已经看得见的不动，列表点击也按 nearest 保证可见', async () => {
    const { host, layoutStore, commentsView } = mountShell();
    const doc = createFakeController('doc-scroll', [
      makeThread('u1'),
      makeThread('r"1', { resolvedAt: NOW - 1000 }),
    ]);
    cleanups.push(registerDocumentComments(doc.controller));
    layoutStore.state.activeDocument = { id: 'doc-scroll', type: 'editor', projectId: 'p1' };
    commentsView.setListOpen(true);
    await flush();

    const body = host.querySelector<HTMLElement>('.comment-list__body')!;
    let scrollTop = 0;
    const scrollIntoViewMock = vi.fn(function (this: HTMLElement, options?: ScrollIntoViewOptions) {
      // 模拟浏览器原生 block: 'nearest'：仅当元素在视口外（顶部 > 300）时改变 scrollTop，已在视口内不动。
      expect(options).toEqual({ block: 'nearest' });
      if (this.dataset.threadId === 'r"1') {
        scrollTop = 290;
      }
    });
    Element.prototype.scrollIntoView = scrollIntoViewMock;

    // 外部选中含引号编号的已解决讨论 -> 自动切到已解决页，按 dataset.threadId 找到元素并滚动。
    doc.activeThreadId.value = 'r"1';
    await flush();

    const resolvedTab = host.querySelectorAll<HTMLButtonElement>('[role="tab"]')[1]!;
    expect(resolvedTab.getAttribute('aria-selected')).toBe('true');
    expect(scrollIntoViewMock).toHaveBeenCalledTimes(1);
    expect(scrollTop).toBe(290);

    // 外部选中已经看得见的 u1 -> 切回未解决页，scrollIntoView({ block: 'nearest' }) 保持位置不动。
    scrollIntoViewMock.mockClear();
    const beforeVisibleTop = scrollTop;
    doc.activeThreadId.value = 'u1';
    await flush();
    const unresolvedTab = host.querySelectorAll<HTMLButtonElement>('[role="tab"]')[0]!;
    expect(unresolvedTab.getAttribute('aria-selected')).toBe('true');
    expect(scrollIntoViewMock).toHaveBeenCalledWith({ block: 'nearest' });
    expect(scrollTop).toBe(beforeVisibleTop);
    expect(body.children.length).toBe(1);

    // 列表内部点击 u1 -> 触发 reveal，同样按 nearest 确保展开后可见。
    doc.activeThreadId.value = null;
    await flush();
    scrollIntoViewMock.mockClear();
    host.querySelector<HTMLButtonElement>('[data-thread-id="u1"] .comment-thread__trigger')!.click();
    await flush();
    expect(doc.reveal).toHaveBeenCalledWith('u1');
    expect(scrollIntoViewMock).toHaveBeenCalledWith({ block: 'nearest' });
  });

  it('列表开着时同一文档登记了新的接口，之后的回复落在新接口上', async () => {
    const { host, layoutStore, commentsView } = mountShell();
    const first = createFakeController('doc-reopen', [makeThread('t1')]);
    const second = createFakeController('doc-reopen', [makeThread('t1')]);
    const closeFirst = registerDocumentComments(first.controller);
    cleanups.push(closeFirst);
    layoutStore.state.activeDocument = { id: 'doc-reopen', type: 'editor', projectId: 'p1' };
    commentsView.setListOpen(true);
    await flush();

    // 同一文档登记新接口并注销旧接口。
    cleanups.push(registerDocumentComments(second.controller));
    closeFirst();
    await flush();

    // 展开讨论并发送回复，必须落到新接口上。
    host.querySelector<HTMLButtonElement>('[data-thread-id="t1"] .comment-thread__trigger')!.click();
    await flush();
    const textarea = host.querySelector<HTMLTextAreaElement>('[data-thread-id="t1"] textarea')!;
    textarea.value = '落在新接口上的回复';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();
    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await flush();

    expect(first.controller.reply).not.toHaveBeenCalled();
    expect(second.controller.reply).toHaveBeenCalledWith('t1', '落在新接口上的回复');
  });

  it('HeaderPane 在主栏与右栏都将评论按钮排在更多菜单左侧', async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const layoutStore = useLayoutStore();
    layoutStore.state.activeDocument = { id: 'doc-header-order', type: 'editor', projectId: 'p1' };
    const doc = createFakeController('doc-header-order', [makeThread('h1')]);
    cleanups.push(registerDocumentComments(doc.controller));

    for (const side of ['main', 'right'] as const) {
      const host = document.createElement('div');
      document.body.append(host);
      const paneApp = createApp({
        render: () =>
          h(HeaderPane, {
            side,
            documentProjectId: null,
            showComments: true,
            breadcrumbs: ['项目', '示例文档'],
            canReturnToParent: false,
            isConversation: false,
            showHistory: false,
            historyOpen: false,
            canToggleTimeline: false,
            timelineCollapsed: true,
            timelineTooltip: '',
            showDocumentMenu: true,
            documentMenuOpen: false,
          }),
      }).use(pinia);
      paneApp.mount(host);
      await flush();

      const actionButtons = [...host.querySelectorAll<HTMLButtonElement>('.header-pane__actions button')];
      expect(actionButtons.length, side).toBe(2);
      expect(actionButtons[0]?.classList.contains('header-comments-button'), side).toBe(true);
      expect(actionButtons[1]?.getAttribute('aria-label'), side).toBe('更多菜单');

      paneApp.unmount();
      host.remove();
    }
  });

  it('换文档时右侧列表的按作者筛选自动回到“全部作者”，不持久化', async () => {
    const { host, layoutStore, commentsView } = mountShell();
    const docA = createFakeController('doc-filter-a', [
      makeThread('fa-1', { author: { kind: 'user' } }),
      makeThread('fa-2', { author: { kind: 'agent', agentId: 'logicCheck', name: '逻辑检查', conversationId: null } }),
    ]);
    const docB = createFakeController('doc-filter-b', [
      makeThread('fb-1', { author: { kind: 'user' } }),
      makeThread('fb-2', { author: { kind: 'agent', agentId: 'logicCheck', name: '逻辑检查', conversationId: null } }),
    ]);
    cleanups.push(registerDocumentComments(docA.controller));
    cleanups.push(registerDocumentComments(docB.controller));

    layoutStore.state.activeDocument = { id: 'doc-filter-a', type: 'editor', projectId: 'p1' };
    commentsView.setListOpen(true);
    await flush();

    // 在 doc-filter-a 中筛选为“逻辑检查”。
    const triggerA = host.querySelector<HTMLButtonElement>('.comment-list__author-filter button')!;
    triggerA.click();
    await flush();
    const optionsA = [...document.querySelectorAll<HTMLElement>('.custom-select__options [role="option"]')];
    optionsA[2]!.click();
    await flush();
    expect(triggerA.textContent?.trim()).toBe('逻辑检查');
    expect(host.querySelectorAll('.comment-list__item').length).toBe(1);

    // 切换到 doc-filter-b：自动回到“全部作者”，显示全部两条评论。
    layoutStore.state.activeDocument = { id: 'doc-filter-b', type: 'editor', projectId: 'p1' };
    await flush();
    const triggerB = host.querySelector<HTMLButtonElement>('.comment-list__author-filter button')!;
    expect(triggerB.textContent?.trim()).toBe('全部作者');
    expect(host.querySelectorAll('.comment-list__item').length).toBe(2);
  });
});

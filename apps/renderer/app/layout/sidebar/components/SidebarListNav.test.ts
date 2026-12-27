// @vitest-environment jsdom
import { createApp, defineComponent, h, markRaw, nextTick, reactive, shallowRef } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const MockLibraryIcon = markRaw(defineComponent({
  name: 'MockLibraryIcon',
  render: () => h('svg', { 'data-icon': 'library' }),
}));

const mockKnowledgeSurface = shallowRef<{
  contribution: { title: string; iconComponent: typeof MockLibraryIcon };
} | null>({
  contribution: { title: '知识库', iconComponent: MockLibraryIcon },
});

vi.mock('@/app/layout/composables/useLayoutLocalization', () => ({
  useLayoutLocalization: () => ({
    layoutMessage: (key: string) => {
      const labels: Record<string, string> = {
        'layout.sidebar.nav.newConversation': '新对话',
        'layout.sidebar.nav.workbench': '总览',
        'layout.sidebar.nav.workbenchUnread': '未读取',
        'layout.sidebar.nav.agents': 'Agent',
        'layout.sidebar.nav.plugins': '插件',
        'layout.sidebar.nav.scheduledTasks': '定时任务',
        'layout.sidebar.nav.hideFromSidebar': '从侧边栏隐藏',
        'layout.sidebar.nav.customizeSidebar': '自定义侧边栏…',
        'layout.sidebar.nav.more': '更多',
        'layout.sidebar.nav.showInSidebar': '侧边栏显示',
        'layout.sidebar.nav.resetToDefault': '恢复默认',
      };
      return labels[key] ?? key;
    },
  }),
}));

vi.mock('@/app/localization', () => ({
  useLocalization: () => ({ t: (value: unknown) => String(value) }),
}));

vi.mock('@/app/plugins/composables', () => ({
  useApplicationSurface: () => mockKnowledgeSurface,
}));

import SidebarListNav from './SidebarListNav.vue';

function mountSidebarNav(initialProps: {
  activeScene?: string;
  isPluginStoreActive?: boolean;
  isScheduledTasksActive?: boolean;
  scheduledTasksUnread?: number;
  workbenchNeeds?: number;
  workbenchNeedsPartial?: boolean;
} = {}) {
  const pinia = createPinia();
  setActivePinia(pinia);
  const props = reactive({
    activeScene: initialProps.activeScene ?? 'workspace',
    isPluginStoreActive: initialProps.isPluginStoreActive ?? false,
    isScheduledTasksActive: initialProps.isScheduledTasksActive ?? false,
    scheduledTasksUnread: initialProps.scheduledTasksUnread ?? 0,
    isCustomAgentsActive: false,
    isWorkbenchActive: false,
    workbenchNeeds: initialProps.workbenchNeeds ?? 0,
    workbenchNeedsPartial: initialProps.workbenchNeedsPartial ?? false,
  });
  const onNewConversation = vi.fn();
  const onKnowledgeBaseClick = vi.fn();
  const onPluginStoreClick = vi.fn();
  const onScheduledTasksClick = vi.fn();

  const root = document.createElement('div');
  document.body.append(root);
  const app = createApp({
    render: () => h(SidebarListNav, {
      ...props,
      onNewConversation,
      onKnowledgeBaseClick,
      onPluginStoreClick,
      onScheduledTasksClick,
    }),
  });
  app.use(pinia);
  app.mount(root);

  return {
    root,
    props,
    onNewConversation,
    onKnowledgeBaseClick,
    onPluginStoreClick,
    onScheduledTasksClick,
    unmount() {
      app.unmount();
      root.remove();
    },
  };
}

function visibleLabels(root: HTMLElement): string[] {
  return [...root.querySelectorAll('.nav-label')].map(el => el.textContent?.trim() ?? '');
}

function findEntryByLabel(root: HTMLElement, label: string): HTMLButtonElement | undefined {
  return [...root.querySelectorAll<HTMLButtonElement>('.sidebar-entry')]
    .find(entry => entry.querySelector('.nav-label')?.textContent?.trim() === label);
}

function queryActiveOverlay(selector: string): HTMLElement | null {
  const candidates = [...document.querySelectorAll<HTMLElement>(selector)];
  return candidates.find(el => !el.classList.contains('linnya-dropdown-leave-active')) ?? null;
}

function findMenuOptionByText(containerSelector: string, text: string): HTMLElement | undefined {
  const container = queryActiveOverlay(containerSelector);
  if (!container) return undefined;
  return [...container.querySelectorAll<HTMLElement>('[role="menuitem"]')]
    .find(item => item.textContent?.includes(text));
}

describe('SidebarListNav', () => {
  beforeEach(() => {
    mockKnowledgeSurface.value = {
      contribution: { title: '知识库', iconComponent: MockLibraryIcon },
    };
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('右键隐藏后入口消失、“更多”出现并带上未读数；从“更多”打开隐藏页面发出原事件；全部恢复后“更多”消失', async () => {
    const view = mountSidebarNav({ scheduledTasksUnread: 3 });
    try {
      expect(visibleLabels(view.root)).toEqual(['新对话', '总览', '知识库', 'Agent', '插件', '定时任务']);
      expect(view.root.querySelector('[data-testid="sidebar-nav-more"]')).toBeNull();

      // 右键“定时任务”
      const scheduledEntry = view.root.querySelector<HTMLButtonElement>('[data-testid="sidebar-scheduled-tasks"]');
      expect(scheduledEntry).not.toBeNull();
      scheduledEntry?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 80, clientY: 160 }));
      await nextTick();
      expect(scheduledEntry?.classList.contains('is-menu-open')).toBe(true);

      // 点击“从侧边栏隐藏”
      const hideOption = findMenuOptionByText('[data-testid="sidebar-nav-context-menu"]', '从侧边栏隐藏');
      expect(hideOption).toBeDefined();
      hideOption?.click();
      await nextTick();

      // 定时任务消失，“更多”出现并带未读数 3
      expect(visibleLabels(view.root)).toEqual(['新对话', '总览', '知识库', 'Agent', '插件', '更多']);
      const moreButton = view.root.querySelector<HTMLButtonElement>('[data-testid="sidebar-nav-more"]');
      expect(moreButton?.querySelector('.nav-badge')?.textContent?.trim()).toBe('3');

      // 当前打开的页面是隐藏的定时任务时，“更多”行显示选中态
      view.props.isScheduledTasksActive = true;
      await nextTick();
      expect(moreButton?.classList.contains('linnya-ui-is-selected')).toBe(true);

      // 点击“更多”弹出菜单，包含隐藏项与未读数，点击发出原事件 scheduled-tasks-click
      moreButton?.click();
      await nextTick();
      const hiddenScheduledOption = findMenuOptionByText('[data-testid="sidebar-nav-more-menu"]', '定时任务');
      expect(hiddenScheduledOption?.textContent).toContain('3');
      hiddenScheduledOption?.click();
      await nextTick();
      expect(view.onScheduledTasksClick).toHaveBeenCalledOnce();
      expect(queryActiveOverlay('[data-testid="sidebar-nav-more-menu"]')).toBeNull();

      // 从“更多”打开“自定义侧边栏…”并点击恢复“定时任务”
      moreButton?.click();
      await nextTick();
      const customizeOption = findMenuOptionByText('[data-testid="sidebar-nav-more-menu"]', '自定义侧边栏…');
      customizeOption?.click();
      await nextTick();
      expect(queryActiveOverlay('[data-testid="sidebar-customize-panel"]')).not.toBeNull();

      const hiddenPanelRow = [...document.querySelectorAll<HTMLButtonElement>('.visibility-order-panel__item.is-hidden')]
        .find(item => item.textContent?.includes('定时任务'));
      expect(hiddenPanelRow).toBeDefined();
      hiddenPanelRow?.click();
      await nextTick();

      // 全部恢复后“更多”消失
      expect(visibleLabels(view.root)).toEqual(['新对话', '总览', '知识库', 'Agent', '插件', '定时任务']);
      expect(view.root.querySelector('[data-testid="sidebar-nav-more"]')).toBeNull();
    } finally {
      view.unmount();
    }
  });

  it('总览的数字没读全时显示说明；收进“更多”后不计入合计，菜单里仍写明没读全', async () => {
    const view = mountSidebarNav({ scheduledTasksUnread: 3, workbenchNeeds: 5, workbenchNeedsPartial: true });
    try {
      const entry = view.root.querySelector<HTMLButtonElement>('[data-testid="sidebar-workbench"]');
      expect(entry?.querySelector('.nav-note')?.textContent).toBe('未读取');
      expect(entry?.querySelector('.nav-badge')).toBeNull();

      for (const testId of ['sidebar-workbench', 'sidebar-scheduled-tasks']) {
        view.root.querySelector(`[data-testid="${testId}"]`)
          ?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
        await nextTick();
        findMenuOptionByText('[data-testid="sidebar-nav-context-menu"]', '从侧边栏隐藏')?.click();
        await nextTick();
      }
      const more = view.root.querySelector<HTMLButtonElement>('[data-testid="sidebar-nav-more"]');
      expect(more?.querySelector('.nav-badge')?.textContent).toBe('3');
      more?.click();
      await nextTick();
      expect(findMenuOptionByText('[data-testid="sidebar-nav-more-menu"]', '总览')?.textContent).toContain('未读取');
    } finally {
      view.unmount();
    }
  });

  it('右键“新对话”只有“自定义侧边栏…”，按 Esc 关闭面板并归还焦点，拖动可换位', async () => {
    const view = mountSidebarNav();
    try {
      const newChatButton = findEntryByLabel(view.root, '新对话');
      expect(newChatButton).toBeDefined();

      // 右键“新对话”只有一项
      newChatButton?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 60, clientY: 60 }));
      await nextTick();
      const menuItems = [...document.querySelectorAll<HTMLElement>('[data-testid="sidebar-nav-context-menu"] [role="menuitem"]')];
      expect(menuItems.map(el => el.textContent?.trim())).toEqual(['自定义侧边栏…']);

      // 打开自定义面板时，“恢复默认”在默认状态下禁用
      menuItems[0]?.click();
      await nextTick();
      const panel = queryActiveOverlay('[data-testid="sidebar-customize-panel"]');
      expect(panel).not.toBeNull();
      const resetButton = panel?.querySelector<HTMLButtonElement>('.visibility-order-panel__reset');
      expect(resetButton?.disabled).toBe(true);

      // 按 Esc 关闭后焦点回到“新对话”
      panel?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await nextTick();
      expect(queryActiveOverlay('[data-testid="sidebar-customize-panel"]')).toBeNull();
      expect(document.activeElement).toBe(newChatButton);

      // 直接拖动“定时任务”到“知识库”位置
      const kb = findEntryByLabel(view.root, '知识库');
      const sched = findEntryByLabel(view.root, '定时任务');
      sched?.dispatchEvent(new Event('dragstart', { bubbles: true }));
      kb?.dispatchEvent(new Event('dragover', { bubbles: true, cancelable: true }));
      await nextTick();
      expect(kb?.classList.contains('is-drop-before')).toBe(true);
      kb?.dispatchEvent(new Event('drop', { bubbles: true, cancelable: true }));
      await nextTick();
      expect(visibleLabels(view.root)).toEqual(['新对话', '总览', '定时任务', '知识库', 'Agent', '插件']);
    } finally {
      view.unmount();
    }
  });

  it('外部右键会关闭已开的侧栏右键菜单，避免菜单叠放', async () => {
    const view = mountSidebarNav();
    try {
      const pluginsButton = findEntryByLabel(view.root, '插件');
      pluginsButton?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 70, clientY: 120 }));
      await nextTick();
      expect(queryActiveOverlay('[data-testid="sidebar-nav-context-menu"]')).not.toBeNull();

      // 在别处右键（模拟文件树）
      const outside = document.createElement('div');
      document.body.append(outside);
      outside.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
      await nextTick();
      expect(queryActiveOverlay('[data-testid="sidebar-nav-context-menu"]')).toBeNull();
    } finally {
      view.unmount();
    }
  });
});

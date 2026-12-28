// @vitest-environment jsdom
import { createApp, h, nextTick, reactive } from 'vue';
import { describe, expect, it, vi } from 'vitest';
vi.mock('@/app/layout/composables/useLayoutLocalization', () => ({ useLayoutLocalization: () => ({ layoutMessage: (key: string) => key }) }));
import SidebarProjectNav from './SidebarProjectNav.vue';

describe('项目侧栏导航入口', () => {
  it.each(['chat', 'files'] as const)('%s 模式都可进入概览，并反映当前页面', async sidebarMode => {
    const props = reactive({
      projectName: 'Project',
      sidebarMode,
      overviewSelected: false,
      scheduledTasksSelected: false,
      chatSearchQuery: '',
      fileSearchQuery: '',
      showCreateMenu: false,
      createOptions: [],
    });
    const opened = vi.fn();
    const root = document.createElement('div');
    document.body.append(root);
    const app = createApp({ render: () => h(SidebarProjectNav, { ...props, onOpenOverview: opened }) });
    try {
      app.mount(root);
      const entry = root.querySelector<HTMLButtonElement>('.project-nav-overview-entry');
      expect(entry).not.toBeNull();
      entry?.click();
      expect(opened).toHaveBeenCalledOnce();
      expect(entry?.hasAttribute('aria-current')).toBe(false);
      props.overviewSelected = true;
      await nextTick();
      expect(entry?.getAttribute('aria-current')).toBe('page');
    } finally {
      app.unmount();
      root.remove();
    }
  });

  it('项目侧栏改为「等你处理」快捷方式，不渲染重复的项目收件角标，点击触发进入统一页筛选', async () => {
    const props = reactive({
      projectName: 'Project',
      sidebarMode: 'chat' as const,
      overviewSelected: false,
      scheduledTasksSelected: false,
      needsSelected: false,
      chatSearchQuery: '',
      fileSearchQuery: '',
      showCreateMenu: false,
      createOptions: [],
    });
    const openNeeds = vi.fn();
    const root = document.createElement('div');
    document.body.append(root);
    const app = createApp({ render: () => h(SidebarProjectNav, { ...props, onOpenNeeds: openNeeds }) });
    try {
      app.mount(root);
      const needsEntry = root.querySelector<HTMLButtonElement>('[data-testid="sidebar-project-needs"]');
      expect(needsEntry).not.toBeNull();
      expect(root.querySelector('[data-testid="sidebar-project-inbox"]')).toBeNull();
      expect(root.querySelector('[data-testid="sidebar-project-inbox-badge"]')).toBeNull();

      needsEntry?.click();
      expect(openNeeds).toHaveBeenCalledOnce();

      props.needsSelected = true;
      await nextTick();
      expect(needsEntry?.getAttribute('aria-current')).toBe('page');
      expect(needsEntry?.classList.contains('linnya-ui-is-selected')).toBe(true);
    } finally {
      app.unmount();
      root.remove();
    }
  });
});

// @vitest-environment jsdom
import { createApp, h, nextTick, reactive } from 'vue';
import { describe, expect, it, vi } from 'vitest';
vi.mock('@/app/layout/composables/useLayoutLocalization', () => ({ useLayoutLocalization: () => ({ layoutMessage: (key: string) => key }) }));
import SidebarProjectNav from './SidebarProjectNav.vue';
describe('项目概览侧栏入口', () => {
  it.each(['chat', 'file'] as const)('%s 模式都可进入概览，并反映当前页面', async sidebarMode => {
    const props = reactive({ projectName: 'Project', sidebarMode, overviewSelected: false,
      chatSearchQuery: '', fileSearchQuery: '', showCreateMenu: false, createOptions: [] });
    const opened = vi.fn();
    const root = document.createElement('div'); document.body.append(root);
    const app = createApp({ render: () => h(SidebarProjectNav, { ...props, onOpenOverview: opened }) });
    try {
      app.mount(root);
      const entry = root.querySelector<HTMLButtonElement>('.project-nav-overview-entry');
      expect(entry).not.toBeNull(); entry?.click(); expect(opened).toHaveBeenCalledOnce();
      expect(entry?.hasAttribute('aria-current')).toBe(false);
      props.overviewSelected = true; await nextTick(); expect(entry?.getAttribute('aria-current')).toBe('page');
    } finally { app.unmount(); root.remove(); }
  });

  it('展示项目收件箱入口与待处理数角标，点击触发打开收件箱', async () => {
    const props = reactive({
      projectName: 'Project',
      sidebarMode: 'chat' as const,
      overviewSelected: false,
      inboxSelected: false,
      inboxPendingCount: 0,
      chatSearchQuery: '',
      fileSearchQuery: '',
      showCreateMenu: false,
      createOptions: [],
    });
    const openInbox = vi.fn();
    const root = document.createElement('div');
    document.body.append(root);
    const app = createApp({ render: () => h(SidebarProjectNav, { ...props, onOpenInbox: openInbox }) });
    try {
      app.mount(root);
      const inboxEntry = root.querySelector<HTMLButtonElement>('[data-testid="sidebar-project-inbox"]');
      expect(inboxEntry).not.toBeNull();
      expect(root.querySelector('[data-testid="sidebar-project-inbox-badge"]')).toBeNull();

      inboxEntry?.click();
      expect(openInbox).toHaveBeenCalledOnce();

      props.inboxPendingCount = 4;
      props.inboxSelected = true;
      await nextTick();
      expect(root.querySelector('[data-testid="sidebar-project-inbox-badge"]')?.textContent?.trim()).toBe('4');
      expect(inboxEntry?.classList.contains('linnya-ui-is-selected')).toBe(true);
    } finally {
      app.unmount();
      root.remove();
    }
  });
});

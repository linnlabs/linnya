// @vitest-environment jsdom

import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InboxNotice, InboxPage } from '@app/schemas/inbox';

const mocks = vi.hoisted(() => ({
  openProjectWorkspaceFromSidebar: vi.fn(),
  setSidebarNav: vi.fn(),
  list: vi.fn(),
  onChangedCallback: null as ((projectId: string) => void) | null,
  onNotifyCallback: null as ((notice: InboxNotice, open: boolean) => void) | null,
  scopeChangeCallback: null as ((event: { scope: { kind: 'project'; projectId: string } | { kind: 'linnya-assistant' } }) => void) | null,
  currentProjectId: 'p1' as string | null,
}));

vi.mock('@/domains/inbox/adapters/inboxClient', () => ({
  inboxClient: {
    isAvailable: () => true,
    list: mocks.list,
    onChanged: (cb: (projectId: string) => void) => {
      mocks.onChangedCallback = cb;
      return vi.fn();
    },
    onNotify: (cb: (notice: InboxNotice, open: boolean) => void) => {
      mocks.onNotifyCallback = cb;
      return vi.fn();
    },
  },
}));

vi.mock('@/app/layout/orchestration/openProjectWorkspaceFromSidebar', () => ({
  openProjectWorkspaceFromSidebar: mocks.openProjectWorkspaceFromSidebar,
}));

vi.mock('@/app/layout/store/layoutStore', () => ({
  useLayoutStore: () => ({
    setSidebarNav: mocks.setSidebarNav,
  }),
}));

vi.mock('@/app/navigation', () => ({
  useNavigationScope: () => ({
    get currentProjectId() {
      return mocks.currentProjectId;
    },
    onScopeDidChange: (cb: (event: { scope: { kind: 'project'; projectId: string } | { kind: 'linnya-assistant' } }) => void) => {
      mocks.scopeChangeCallback = cb;
      return vi.fn();
    },
  }),
}));

vi.mock('@/domains/workspace/store', () => ({
  useWorkspaceProjectsStore: () => ({
    projects: [
      { id: 'p1', name: '供应链' },
      { id: 'p2', name: '客户支持' },
    ],
  }),
}));

import { useNotificationStore } from '@/app/notification';
import { useInboxModalStore, useInboxStore } from '@/domains/inbox';
import { startInboxAppNotifications } from '../startInboxAppNotifications';

function makeCountPage(pendingCount: number, unreadCount = pendingCount): InboxPage {
  return {
    items: [],
    pending_count: pendingCount,
    unread_count: unreadCount,
    next_cursor: null,
    settings: { muted: false, conversation_id: null },
  };
}

async function flush(): Promise<void> {
  for (let i = 0; i < 4; i += 1) {
    await Promise.resolve();
  }
}

describe('收件箱应用级通知、导航与后台静默计数更新', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    mocks.currentProjectId = 'p1';
    mocks.onChangedCallback = null;
    mocks.onNotifyCallback = null;
    mocks.scopeChangeCallback = null;
    mocks.openProjectWorkspaceFromSidebar.mockReset().mockResolvedValue(true);
    mocks.setSidebarNav.mockReset();
    mocks.list.mockReset().mockResolvedValue(makeCountPage(2));
  });

  it('onChanged 后台静默更新项目数量而不弹前台通知，且跨项目严格隔离', async () => {
    const dispose = startInboxAppNotifications();
    await flush();

    const inboxStore = useInboxStore();
    const notifications = useNotificationStore();
    expect(inboxStore.pendingCountOf('p1')).toBe(2);
    expect(inboxStore.pendingCountOf('p2')).toBe(0);
    expect(notifications.visible).toEqual([]);

    mocks.list.mockResolvedValueOnce(makeCountPage(5, 3));
    mocks.onChangedCallback?.('p1');
    await flush();

    expect(inboxStore.pendingCountOf('p1')).toBe(5);
    expect(inboxStore.pendingCountOf('p2')).toBe(0);
    expect(notifications.visible).toEqual([]);

    // 切到项目二时静默读取项目二的待处理数。
    mocks.currentProjectId = 'p2';
    mocks.list.mockResolvedValueOnce(makeCountPage(4, 4));
    mocks.scopeChangeCallback?.({ scope: { kind: 'project', projectId: 'p2' } });
    await flush();

    expect(inboxStore.pendingCountOf('p2')).toBe(4);
    expect(inboxStore.pendingCountOf('p1')).toBe(5);

    dispose();
  });

  it('onNotify(open=false) 前台用原全局通知提示不含正文，点查看导航；open=true 直接导航到对应项目和来件或汇总', async () => {
    const dispose = startInboxAppNotifications();
    await flush();

    const notifications = useNotificationStore();
    const modalStore = useInboxModalStore();

    // open=false：前台提示。
    mocks.onNotifyCallback?.({ project_id: 'p2', item_id: 'item-7', count: 1 }, false);
    expect(notifications.visible).toHaveLength(1);
    expect(notifications.visible[0]?.message).toBe('「客户支持」收件箱收到 1 条新来件。');
    expect(notifications.visible[0]?.action?.label).toBe('查看');

    // 点击全局通知的「查看」按钮导航到目标项目与来件。
    notifications.visible[0]?.action?.onClick();
    await flush();
    expect(mocks.openProjectWorkspaceFromSidebar).toHaveBeenCalledWith('p2');
    expect(mocks.setSidebarNav).toHaveBeenCalledWith('project');
    expect(modalStore.visible).toBe(true);
    expect(modalStore.projectId).toBe('p2');
    expect(modalStore.targetItemId).toBe('item-7');

    // 当用户已打开同一项目收件箱时，不再重复弹出前台提示。
    const firstId = notifications.visible[0]?.id;
    if (firstId !== undefined) notifications.hide(firstId);
    mocks.onNotifyCallback?.({ project_id: 'p2', item_id: 'item-8', count: 1 }, false);
    expect(notifications.visible).toHaveLength(0);

    // open=true（系统通知点击，汇总 item_id=null）：直接导航到目标项目并打开汇总列表。
    mocks.onNotifyCallback?.({ project_id: 'p1', item_id: null, count: 3 }, true);
    await flush();
    expect(mocks.openProjectWorkspaceFromSidebar).toHaveBeenLastCalledWith('p1');
    expect(modalStore.projectId).toBe('p1');
    expect(modalStore.targetItemId).toBeNull();

    dispose();
  });
});

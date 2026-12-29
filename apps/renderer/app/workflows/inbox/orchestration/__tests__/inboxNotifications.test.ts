// @vitest-environment jsdom

import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InboxNotice } from '@app/schemas/inbox';

const mocks = vi.hoisted(() => ({
  openWorkbench: vi.fn(),
  list: vi.fn(),
  refreshWorkbench: vi.fn(),
  onChangedCallbacks: [] as Array<(projectId: string) => void>,
  onNotifyCallback: null as ((notice: InboxNotice, open: boolean) => void) | null,
  sceneKind: 'workspace' as 'workspace' | 'workbench',
}));

vi.mock('@/domains/inbox/adapters/inboxClient', () => ({
  inboxClient: {
    isAvailable: () => true,
    list: mocks.list,
    onChanged: (cb: (projectId: string) => void) => {
      mocks.onChangedCallbacks.push(cb);
      return vi.fn();
    },
    onNotify: (cb: (notice: InboxNotice, open: boolean) => void) => {
      mocks.onNotifyCallback = cb;
      return vi.fn();
    },
  },
}));

vi.mock('@/shared/ports/workspaceNavigationPort', () => ({
  getWorkspaceNavigationPort: () => ({
    openWorkbench: mocks.openWorkbench,
  }),
}));

vi.mock('@/app/layout/store/layoutStore', () => ({
  useLayoutStore: () => ({
    state: {
      get scene() {
        return { kind: mocks.sceneKind };
      },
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

vi.mock('@/domains/scheduled-tasks', () => ({
  scheduledTasksClient: { onChanged: () => () => undefined },
}));

vi.mock('@/shared/ipc/workspaceMutationSubscription', () => ({
  subscribeToWorkspaceMutation: () => () => undefined,
}));

vi.mock('@/domains/workbench/orchestration/refreshWorkbench', () => ({
  refreshWorkbench: mocks.refreshWorkbench,
}));

vi.mock('@/domains/workbench/orchestration/startWorkbenchLifecycle', () => ({
  startWorkbenchLifecycle: () => () => undefined,
  refreshWorkbenchIfViewed: vi.fn(),
  watchWorkbench: () => () => undefined,
}));

import { useNotificationStore } from '@/app/notification';
import { useInboxStore } from '@/domains/inbox';
import { useWorkbenchViewStore } from '@/domains/workbench';
import { startWorkbenchAppLifecycle } from '@/app/workflows/workbench/orchestration/startWorkbenchAppLifecycle';
import { startInboxAppNotifications } from '../startInboxAppNotifications';

async function flush(): Promise<void> {
  for (let i = 0; i < 4; i += 1) {
    await Promise.resolve();
  }
}

describe('来件应用级通知、统一导航与共用汇总刷新', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    mocks.sceneKind = 'workspace';
    mocks.onChangedCallbacks = [];
    mocks.onNotifyCallback = null;
    mocks.openWorkbench.mockReset().mockResolvedValue(true);
    mocks.list.mockReset();
    mocks.refreshWorkbench.mockReset().mockResolvedValue(undefined);
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      writable: true,
      value: {
        plugins: { onChanged: () => () => undefined },
      },
    });
  });

  it('onChanged 接到共用的总览汇总刷新并递增变更序号，不再发独立计数 list 请求', async () => {
    const disposeWorkbench = startWorkbenchAppLifecycle();
    const disposeInbox = startInboxAppNotifications();
    await flush();

    const inboxStore = useInboxStore();
    const notifications = useNotificationStore();
    expect(mocks.list).not.toHaveBeenCalled();

    for (const cb of mocks.onChangedCallbacks) cb('p1');
    await flush();

    expect(mocks.refreshWorkbench).toHaveBeenCalledOnce();
    expect(inboxStore.changeSeqOf('p1')).toBe(1);
    expect(inboxStore.changeSeqOf('p2')).toBe(0);
    expect(mocks.list).not.toHaveBeenCalled();
    expect(notifications.visible).toEqual([]);

    disposeInbox();
    disposeWorkbench();
  });

  it('onNotify 走正式导航屏障进入总览定位原件或项目来件筛选，前台已可见时不重复弹提示', async () => {
    const dispose = startInboxAppNotifications();
    await flush();

    const notifications = useNotificationStore();
    const view = useWorkbenchViewStore();

    // open=false：前台展示不含正文的提示，点「查看」经 openWorkbench 直达原件。
    mocks.onNotifyCallback?.({ project_id: 'p2', item_id: 'item-7', count: 1 }, false);
    expect(notifications.visible).toHaveLength(1);
    expect(notifications.visible[0]?.message).toBe('「客户支持」收到 1 条新来件。');
    expect(notifications.visible[0]?.action?.label).toBe('查看');

    notifications.visible[0]?.action?.onClick();
    await flush();
    expect(mocks.openWorkbench).toHaveBeenCalledWith({
      projectId: 'p2',
      needKind: null,
      inboxItemId: 'item-7',
    });

    // 前台已打开该项目的对应来件时，不再重复弹出前台提示。
    const firstId = notifications.visible[0]?.id;
    if (firstId !== undefined) notifications.hide(firstId);
    mocks.sceneKind = 'workbench';
    view.enterPage('needs');
    view.openIncomingPanel({ projectId: 'p2', itemId: 'item-8', snapshot: null, temporaryJump: false });
    mocks.onNotifyCallback?.({ project_id: 'p2', item_id: 'item-8', count: 1 }, false);
    expect(notifications.visible).toHaveLength(0);

    // open=true 且 item_id 为 null（多项合并提醒）：进入对应项目的来件筛选。
    mocks.onNotifyCallback?.({ project_id: 'p1', item_id: null, count: 3 }, true);
    await flush();
    expect(mocks.openWorkbench).toHaveBeenLastCalledWith({
      projectId: 'p1',
      needKind: 'incoming',
      inboxItemId: null,
    });

    dispose();
  });
});

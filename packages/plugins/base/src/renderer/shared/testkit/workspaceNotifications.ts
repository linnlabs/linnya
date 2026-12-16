import { beforeEach, vi } from 'vitest';
import { hideWorkspaceNotification, showWorkspaceNotification } from '@plugin/renderer/workspaceRuntime';

// 只替换插件边界。用实际交给宿主的动作验证回写，不在夹具里再造一个通知队列。
vi.mock('@plugin/renderer/workspaceRuntime', () => ({
  showWorkspaceNotification: vi.fn(),
  hideWorkspaceNotification: vi.fn(),
}));

export const showNotice = vi.mocked(showWorkspaceNotification);
export const hideNotice = vi.mocked(hideWorkspaceNotification);
beforeEach(() => {
  showNotice.mockClear();
  hideNotice.mockClear();
});

export function lastNoticeAction() {
  const action = showNotice.mock.lastCall?.[2]?.action;
  if (!action) throw new Error('通知缺少操作');
  return action;
}

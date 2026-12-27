import {
  InboxItemSchema,
  InboxNoticeSchema,
  InboxPageSchema,
  InboxOverviewPageSchema,
  InboxPendingTotalSchema,
  type InboxOverviewPage,
  type InboxOverviewRequest,
  InboxSettingsSchema,
  type InboxItem,
  type InboxNotice,
  type InboxPage,
} from '@app/schemas/inbox';
import type {
  InboxConfigureRequest,
  InboxListRequest,
  InboxSettings,
  InboxUpdateRequest,
} from '../definitions/inbox';

/**
 * 项目收件箱 Renderer 到 Electron Preload 的唯一边界。
 * 所有跨进程返回先经 `@app/schemas/inbox` 严格解析后再进入界面状态，不猜测或补全字段。
 */
function api() {
  return window.electronAPI.inbox;
}

export const inboxClient = {
  isAvailable(): boolean {
    return Boolean(window.electronAPI?.inbox);
  },

  async pendingTotal(): Promise<number> {
    return InboxPendingTotalSchema.parse(await api().pendingTotal());
  },

  async overview(request: InboxOverviewRequest): Promise<InboxOverviewPage> {
    return InboxOverviewPageSchema.parse(await api().overview(request));
  },

  async list(request: InboxListRequest): Promise<InboxPage> {
    return InboxPageSchema.parse(await api().list(request));
  },

  async update(request: InboxUpdateRequest): Promise<InboxItem> {
    return InboxItemSchema.parse(await api().update(request));
  },

  async configure(request: InboxConfigureRequest): Promise<InboxSettings> {
    return InboxSettingsSchema.parse(await api().configure(request));
  },

  onChanged(callback: (projectId: string) => void): () => void {
    return api().onChanged(callback);
  },

  /**
   * `open === false`：窗口在前台，由 app 层展示不含正文的全局提示；
   * `open === true`：用户点击了系统通知，导航到对应项目及对应来件或汇总视图。
   * 解析失败的事件只记录诊断日志，不影响界面。
   */
  onNotify(callback: (event: InboxNotice, open: boolean) => void): () => void {
    return api().onNotify((payload: unknown, open: boolean) => {
      const parsed = InboxNoticeSchema.safeParse(payload);
      if (parsed.success) callback(parsed.data, open);
      else console.warn('[inbox] 收到无法识别的收件箱通知', parsed.error.issues);
    });
  },
};

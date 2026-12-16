import { z } from 'zod';

/** 桌面主窗口接受一次“触发粘贴”请求的专用频道；不进入通用 IPC 白名单。 */
export const WINDOW_PASTE_CHANNEL = 'desktop:window-paste';

export const WindowPasteFailureReasonSchema = z.enum([
  'permission_denied',
  'window_not_focused',
  'unavailable',
]);
export type WindowPasteFailureReason = z.infer<typeof WindowPasteFailureReasonSchema>;

/** 只回报是否已把粘贴交给当前焦点元素，不返回剪贴板内容。 */
export const WindowPasteResultSchema = z.discriminatedUnion('ok', [
  z.strictObject({ ok: z.literal(true) }),
  z.strictObject({ ok: z.literal(false), reason: WindowPasteFailureReasonSchema }),
]);
export type WindowPasteResult = z.infer<typeof WindowPasteResultSchema>;

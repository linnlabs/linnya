import type { IpcRenderer } from 'electron';
import {
  WINDOW_PASTE_CHANNEL,
  WindowPasteResultSchema,
  type WindowPasteResult,
} from '@app/schemas';

/** 只暴露“触发一次主窗口粘贴”的窄入口；结果由同一份 schema 校验，不携带剪贴板内容。 */
export function buildWindowPastePreloadApi(ipcRenderer: Pick<IpcRenderer, 'invoke'>) {
  return {
    triggerWindowPaste: async (): Promise<WindowPasteResult> => {
      // 没有用户操作也能触发的话，页面脚本可以让自己的输入框接住粘贴，等于静默读取剪贴板。
      if (!navigator.userActivation.isActive) return { ok: false, reason: 'permission_denied' };
      return WindowPasteResultSchema.parse(await ipcRenderer.invoke(WINDOW_PASTE_CHANNEL));
    },
  };
}

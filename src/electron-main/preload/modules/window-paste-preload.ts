import type { IpcRenderer } from 'electron';
import {
  WINDOW_PASTE_CHANNEL,
  WindowPasteResultSchema,
  type WindowPasteResult,
} from '@app/schemas';

/** 只暴露“触发一次主窗口粘贴”的窄入口；结果由同一份 schema 校验，不携带剪贴板内容。 */
export function buildWindowPastePreloadApi(ipcRenderer: Pick<IpcRenderer, 'invoke'>) {
  return {
    triggerWindowPaste: async (): Promise<WindowPasteResult> =>
      WindowPasteResultSchema.parse(await ipcRenderer.invoke(WINDOW_PASTE_CHANNEL)),
  };
}

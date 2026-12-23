import { ipcMain } from 'electron';
import {
  WINDOW_PASTE_CHANNEL,
  WindowPasteResultSchema,
  type WindowPasteResult,
} from '@app/schemas/window-paste';

export interface WindowPasteRequestEvent {
  readonly sender: unknown;
  readonly senderFrame: unknown;
}

export interface WindowPasteMainWindow {
  readonly webContents: {
    readonly mainFrame: unknown;
    paste(): void;
  };
  isDestroyed(): boolean;
  isFocused(): boolean;
}

/**
 * 只接受应用主窗口主框架且窗口在前台时的请求，并让主窗口的焦点元素收到一次真实 paste 事件。
 * 接口不读取也不返回剪贴板内容。
 */
export function triggerMainWindowPaste(
  event: WindowPasteRequestEvent,
  mainWindow: WindowPasteMainWindow | null,
): WindowPasteResult {
  if (
    !mainWindow ||
    mainWindow.isDestroyed() ||
    event.sender !== mainWindow.webContents ||
    event.senderFrame !== mainWindow.webContents.mainFrame
  ) {
    return { ok: false, reason: 'permission_denied' };
  }
  if (!mainWindow.isFocused()) {
    return { ok: false, reason: 'window_not_focused' };
  }
  try {
    mainWindow.webContents.paste();
    return { ok: true };
  } catch (error) {
    console.warn(
      '[WindowPasteIPC] 触发粘贴失败',
      error instanceof Error ? error.name : typeof error,
    );
    return { ok: false, reason: 'unavailable' };
  }
}

export function registerWindowPasteHandler(
  readMainWindow: () => WindowPasteMainWindow | null,
): void {
  ipcMain.handle(WINDOW_PASTE_CHANNEL, event =>
    WindowPasteResultSchema.parse(triggerMainWindowPaste(event, readMainWindow()))
  );
}

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WINDOW_PASTE_CHANNEL } from '@app/schemas';

const electron = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown) => unknown>(),
}));

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, handler: (event: unknown) => unknown) => {
      electron.handlers.set(channel, handler);
    },
  },
}));

import {
  registerWindowPasteHandler,
  triggerMainWindowPaste,
  type WindowPasteMainWindow,
  type WindowPasteRequestEvent,
} from './window-paste-ipc';

function createMainWindow(options: { focused?: boolean; destroyed?: boolean; paste?: () => void } = {}) {
  const mainFrame = {};
  const paste = vi.fn(options.paste ?? (() => undefined));
  const webContents = { mainFrame, paste };
  const window: WindowPasteMainWindow = {
    webContents,
    isDestroyed: () => options.destroyed ?? false,
    isFocused: () => options.focused ?? true,
  };
  const event: WindowPasteRequestEvent = { sender: webContents, senderFrame: mainFrame };
  return { event, mainFrame, paste, window, webContents };
}

beforeEach(() => {
  electron.handlers.clear();
});

describe('主窗口触发粘贴 IPC', () => {
  it('拒绝非主窗口主框架的请求，不调用 webContents.paste', () => {
    const fixture = createMainWindow();
    const otherFrame = {};
    const otherContents = { mainFrame: otherFrame, paste: vi.fn() };
    expect(triggerMainWindowPaste(
      { sender: fixture.webContents, senderFrame: otherFrame },
      fixture.window,
    )).toEqual({ ok: false, reason: 'permission_denied' });
    expect(triggerMainWindowPaste(
      { sender: otherContents, senderFrame: fixture.mainFrame },
      fixture.window,
    )).toEqual({ ok: false, reason: 'permission_denied' });
    expect(triggerMainWindowPaste(fixture.event, null)).toEqual({
      ok: false,
      reason: 'permission_denied',
    });
    expect(fixture.paste).not.toHaveBeenCalled();
    expect(otherContents.paste).not.toHaveBeenCalled();
  });

  it('拒绝后台窗口的请求，不调用 webContents.paste', () => {
    const fixture = createMainWindow({ focused: false });
    expect(triggerMainWindowPaste(fixture.event, fixture.window)).toEqual({
      ok: false,
      reason: 'window_not_focused',
    });
    expect(fixture.paste).not.toHaveBeenCalled();
  });

  it('主窗口主框架且窗口在前台时只触发一次粘贴并返回成功', () => {
    const fixture = createMainWindow();
    expect(triggerMainWindowPaste(fixture.event, fixture.window)).toEqual({ ok: true });
    expect(fixture.paste).toHaveBeenCalledExactlyOnceWith();
    expect(electron.handlers.size).toBe(0);
  });

  it('粘贴命令抛错时返回明确失败', () => {
    const fixture = createMainWindow({
      paste: () => {
        throw new Error('paste failed');
      },
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      expect(triggerMainWindowPaste(fixture.event, fixture.window)).toEqual({
        ok: false,
        reason: 'unavailable',
      });
    } finally {
      warn.mockRestore();
    }
  });

  it('寄存器只接受当前主窗口的请求并校验回执结构', () => {
    const fixture = createMainWindow();
    registerWindowPasteHandler(() => fixture.window);
    const handler = electron.handlers.get(WINDOW_PASTE_CHANNEL);
    expect(handler).toBeTypeOf('function');
    expect(handler?.(fixture.event)).toEqual({ ok: true });
    expect(fixture.paste).toHaveBeenCalledOnce();
  });
});

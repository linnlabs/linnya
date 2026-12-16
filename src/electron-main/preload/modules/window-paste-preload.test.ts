import { describe, expect, it, vi } from 'vitest';
import { WINDOW_PASTE_CHANNEL } from '@app/schemas';
import { buildWindowPastePreloadApi } from './window-paste-preload';

describe('window paste preload', () => {
  it('通过专用频道触发粘贴并用同一份 schema 接纳回执', async () => {
    const invoke = vi.fn(async () => ({ ok: false, reason: 'window_not_focused' }));
    const api = buildWindowPastePreloadApi({ invoke });

    await expect(api.triggerWindowPaste()).resolves.toEqual({
      ok: false,
      reason: 'window_not_focused',
    });
    expect(invoke).toHaveBeenCalledExactlyOnceWith(WINDOW_PASTE_CHANNEL);
  });

  it('主进程返回无法识别的结构时拒绝接纳', async () => {
    const api = buildWindowPastePreloadApi({
      invoke: vi.fn(async () => ({ ok: true, clipboardText: 'secret' })),
    });
    await expect(api.triggerWindowPaste()).rejects.toThrow();
  });
});

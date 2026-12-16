import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRendererWindowPastePort } from './createRendererWindowPastePort';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('renderer window paste port', () => {
  it('解析 Host 回执并把异常、非法结构和缺失 preload 统一转为明确失败', async () => {
    const port = createRendererWindowPastePort();

    vi.stubGlobal('window', {
      electronAPI: { triggerWindowPaste: vi.fn(async () => ({ ok: true })) },
    });
    await expect(port.triggerPaste()).resolves.toEqual({ ok: true });

    vi.stubGlobal('window', {
      electronAPI: {
        triggerWindowPaste: vi.fn(async () => ({ ok: false, reason: 'window_not_focused' })),
      },
    });
    await expect(port.triggerPaste()).resolves.toEqual({
      ok: false,
      reason: 'window_not_focused',
    });

    vi.stubGlobal('window', {
      electronAPI: {
        triggerWindowPaste: vi.fn(async () => {
          throw new Error('ipc unavailable');
        }),
      },
    });
    await expect(port.triggerPaste()).resolves.toEqual({ ok: false, reason: 'unavailable' });

    vi.stubGlobal('window', {
      electronAPI: { triggerWindowPaste: vi.fn(async () => ({ ok: true, text: 'secret' })) },
    });
    await expect(port.triggerPaste()).resolves.toEqual({ ok: false, reason: 'unavailable' });

    vi.stubGlobal('window', { electronAPI: {} });
    await expect(port.triggerPaste()).resolves.toEqual({ ok: false, reason: 'unavailable' });
  });
});

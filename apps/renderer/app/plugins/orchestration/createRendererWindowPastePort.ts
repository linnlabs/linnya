import { WindowPasteResultSchema, type WindowPasteResult } from '@app/schemas';
import type { RendererWindowPastePort } from '@linnya/plugin-host-contract/renderer/windowPaste';

/** 把隔离 Preload 的触发粘贴入口投影为插件 Host 端口；通信失败一律转成明确失败，不抛给插件。 */
export function createRendererWindowPastePort(): RendererWindowPastePort {
  return {
    async triggerPaste(): Promise<WindowPasteResult> {
      try {
        const trigger = window.electronAPI?.triggerWindowPaste;
        if (!trigger) return { ok: false, reason: 'unavailable' };
        return WindowPasteResultSchema.parse(await trigger());
      } catch {
        return { ok: false, reason: 'unavailable' };
      }
    },
  };
}

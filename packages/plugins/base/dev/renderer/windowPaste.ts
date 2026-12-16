import type { WindowPasteResult } from '@plugin/renderer/windowPaste';

// 浏览器开发页没有桌面窗口，空表引导按合同显示手动粘贴的快捷键。
export async function triggerPaste(): Promise<WindowPasteResult> {
  return { ok: false, reason: 'unavailable' };
}

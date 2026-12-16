import type { WindowPasteResult } from '@app/schemas';

export type { WindowPasteResult };

/**
 * 在当前应用主窗口的焦点元素上触发一次真实粘贴。
 * 粘贴内容只由焦点元素的 paste 事件处理，接口不读取也不返回剪贴板内容。
 */
export interface RendererWindowPastePort {
  triggerPaste(): Promise<WindowPasteResult>;
}

export declare function triggerPaste(): Promise<WindowPasteResult>;

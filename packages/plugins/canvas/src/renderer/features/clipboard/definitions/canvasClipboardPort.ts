import type { CanvasElement, CanvasElementId, CanvasPoint } from '@plugin/canvas/shared';
import type { WindowPasteResult } from '@plugin/renderer/windowPaste';
export interface CanvasClipboardPort {
  canHandle(): boolean;
  canWrite(): boolean;
  read(): readonly CanvasElement[];
  prepare(
    elementIds: readonly CanvasElementId[]
  ): Promise<{ readonly elements: readonly CanvasElement[]; readonly text: string }>;
  pastePoint(): CanvasPoint;
  /** 经 Host 在当前窗口焦点元素上触发一次真实粘贴，不返回剪贴板内容。 */
  requestWindowPaste(): Promise<WindowPasteResult>;
  pasteElements(elements: readonly CanvasElement[], point: CanvasPoint): Promise<void>;
  pasteText(text: string, point: CanvasPoint): Promise<void>;
  pasteImages(files: readonly File[], point: CanvasPoint): Promise<void>;
  cut(elements: readonly CanvasElement[]): Promise<void>;
  fail(error: unknown): void;
}

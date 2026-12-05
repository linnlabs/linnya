import type { CanvasKernelIntent } from './canvasKernel';
import type { CanvasKernelText } from './canvasKernelText';

export interface CanvasKernelOptions {
  readonly host: HTMLElement;
  readonly width?: number;
  readonly height?: number;
  readonly resolution?: number;
  readonly bitmapBudgetBytes?: number;
  readonly onIntent?: (intent: CanvasKernelIntent) => void;
  readonly readonly?: boolean;
  readonly readReadonly?: () => boolean;
  readonly readInteractionPreferences?: () => {
    readonly wheelZoom: boolean;
    readonly snapping: boolean;
  };
  readonly renderingMode?: 'interactive' | 'capture';
  /**
   * 绘图缓冲宽度至少按窗口宽度分配，画布区域随侧栏、对话栏收放变宽变窄时不再重新分配缓冲。
   * 只给跟随应用布局变化的画布页面；省略时按显示尺寸分配。
   */
  readonly reserveWindowWidth?: boolean;
  /** 内核显示的文字；省略时用默认中文。 */
  readonly text?: CanvasKernelText;
}

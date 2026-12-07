import type {
  CanvasCamera,
  CanvasCard,
  CanvasCardId,
  CanvasEdgeId,
  CanvasPoint,
  CanvasRectangle,
} from '../../../shared';

export interface CanvasInteractionPreferences {
  readonly wheelZoom: boolean;
  readonly snapping: boolean;
}
export interface CanvasInteractionOptions {
  readonly readonly?: boolean;
  readonly readReadonly?: () => boolean;
  readonly readPreferences?: () => CanvasInteractionPreferences;
}
/** 画布手势的安装结果。 */
export interface CanvasInteractionControl {
  /**
   * 盖在卡面上的 DOM 叠层（选中文档卡的近景详情）挡住了 canvas：叠层把收到的按下交给同一套手势，
   * 之后的移动和松手由 canvas 捕获指针接着处理，拖卡、Shift 点选、Alt 拖复制都与直接按在卡上一致。
   */
  press(event: PointerEvent): void;
  dispose(): void;
}
export interface CanvasSnapAxisTarget {
  readonly value: number;
  readonly start: number;
  readonly end: number;
}
export interface CanvasSnapTargets {
  readonly bounds: CanvasRectangle;
  /** 候选卡外框，等距吸附按移动中的位置现找同一排邻居。 */
  readonly cards: readonly CanvasRectangle[];
  readonly x: readonly CanvasSnapAxisTarget[];
  readonly y: readonly CanvasSnapAxisTarget[];
}

export interface CanvasPointerGesture {
  readonly pointer: number;
  readonly screen: CanvasPoint;
  readonly world: CanvasPoint;
  readonly camera: CanvasCamera;
  readonly id: CanvasCardId | null;
  readonly edgeId: CanvasEdgeId | null;
  readonly pan: boolean;
  readonly locked: boolean;
  readonly selection: readonly CanvasCardId[];
  readonly additive: boolean;
  moved: boolean;
  origins: readonly Pick<CanvasCard, 'id' | 'x' | 'y'>[] | null;
  movingIds: readonly CanvasCardId[] | null;
}

/** 画布光标状态，写在画布根元素的 data-canvas-cursor 上，由样式表换成真实光标。 */
export type CanvasPointerCursor = 'grab' | 'grabbing' | 'copy' | 'pointer';
export interface CanvasPointerCursorState {
  /** 正在拖动卡片（已越过拖动阈值）。 */
  readonly draggingCard: boolean;
  /** 拖动卡片时按着 Alt：松手会复制而不是移动。 */
  readonly copying: boolean;
  /** 正在拖动平移画布。 */
  readonly panning: boolean;
  /** 按住空格、按下中键或只读：拖动会平移画布。 */
  readonly panMode: boolean;
  /** 已按下但还没越过拖动阈值，或正在框选。 */
  readonly pressed: boolean;
  /** 指针下是一条连线。 */
  readonly overEdge: boolean;
  /** 指针下是一张能拖动的卡（未锁定）。 */
  readonly overMovableCard: boolean;
}

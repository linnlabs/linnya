import type { CanvasPoint, CanvasRectangle } from '@plugin/canvas/shared';

/** 新元素的宽高（世界坐标）。 */
export interface CanvasSize {
  readonly width: number;
  readonly height: number;
}

export interface CanvasOpenPlacementInput {
  /** 用户正在看的位置（视口中心，世界坐标）。 */
  readonly center: CanvasPoint;
  readonly size: CanvasSize;
  /** 不能压住的元素；卡片插入只传卡片，分区插入连分区一起传。 */
  readonly obstacles: readonly CanvasRectangle[];
  /** 当前视口对应的世界范围；优先选完整落在里面的空地，避免新元素一出现就在屏幕外。 */
  readonly visible: CanvasRectangle;
}

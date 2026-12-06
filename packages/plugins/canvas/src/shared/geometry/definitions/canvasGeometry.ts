export interface CanvasPoint {
  readonly x: number;
  readonly y: number;
}
export interface CanvasRectangle extends CanvasPoint {
  readonly width: number;
  readonly height: number;
}
export interface CanvasCamera extends CanvasPoint {
  readonly zoom: number;
}

/**
 * 卡片几何矩形四周留给纸面阴影的宽度（世界坐标）：看得见的纸面内缩这么多。
 * 渲染的纸面、选中描边与连线端点共用这一个数；连线端点落在纸面边上，而不是几何框上。
 */
export const CANVAS_CARD_PAPER_INSET = 3;

/**
 * 舞台四边被浮在画布上的界面盖住的屏幕像素（顶部命令条、底部控件栏等）。
 * 相机按它把要看的卡片放进没被盖住的那一块；没有浮层的场景（隐藏出图、历史预览）四边都是 0。
 */
export interface CanvasViewportInsets {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

export const NO_CANVAS_VIEWPORT_INSETS: CanvasViewportInsets = {
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
};

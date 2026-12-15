/*
 * 贴着舞台上选区摆放的浮层（属性浮条、AI 输入框）共用的几何规则：
 * 只在舞台视口里摆放，顶部让出常驻命令条；选区完全看不见时收起，部分可见时按可见部分居中。
 */

/** 浮层与舞台边缘至少留出的距离。 */
const EDGE_GAP = 8;
/** 浮层与选区之间的距离。 */
const SELECTION_GAP = 12;

export interface StageRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface StageSurfaceSize {
  readonly width: number;
  readonly height: number;
}

/** 坐标均为当前 Slides 舞台视口内的 CSS 像素，不与整窗坐标混用。 */
export interface StageSurfaceAnchor {
  readonly selection: StageRect;
  readonly viewport: StageSurfaceSize;
  /** 视口顶部被常驻工具占用的高度；浮层不放进这片区域。 */
  readonly reservedTop?: number;
}

export function resolveStageSurfacePosition(
  anchor: StageSurfaceAnchor,
  surface: StageSurfaceSize,
  preferredSide: 'above' | 'below',
): { readonly left: number; readonly top: number } | null {
  const { selection, viewport } = anchor;
  const right = selection.left + selection.width;
  const bottom = selection.top + selection.height;
  if (right <= 0 || bottom <= 0 || selection.left >= viewport.width || selection.top >= viewport.height) return null;
  // 以可见部分居中；超大 Frame 或移出画布的子元素不会把浮层带出当前 pane。
  const center = (Math.max(0, selection.left) + Math.min(viewport.width, right)) / 2;
  // 顶部常驻命令条下方才是浮层可放的最高位置；任何回落都不能落进命令条，否则浮层被它盖住点不到。
  const minTop = Math.max(EDGE_GAP, anchor.reservedTop ?? 0);
  const maxTop = viewport.height - EDGE_GAP - surface.height;
  const above = selection.top - surface.height - SELECTION_GAP;
  // 选区顶部已滚出可视区时，下方位置贴着命令条下沿，离可见部分最近。
  const below = Math.max(minTop, bottom + SELECTION_GAP);
  const fitsAbove = above >= minTop;
  const fitsBelow = below <= maxTop;
  // 两侧都放不下时：偏上方的浮层停在命令条下沿，偏下方的停在视口底部，都不离开原来的那一侧。
  const top = preferredSide === 'above'
    ? fitsAbove ? above : fitsBelow ? below : minTop
    : fitsBelow ? below : fitsAbove ? above : maxTop;
  return {
    left: constrain(center - surface.width / 2, surface.width, viewport.width),
    // 可视区矮到放不下浮层时仍以命令条下沿为准：宁可浮层下沿越出可视区，也不压在命令条下面。
    top: Math.max(minTop, Math.min(top, maxTop)),
  };
}

function constrain(position: number, size: number, viewport: number): number {
  return Math.max(EDGE_GAP, Math.min(position, viewport - EDGE_GAP - size));
}

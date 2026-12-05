import { CANVAS_CARD_PAPER_INSET } from '../../../shared';
import type { CanvasAppearance } from '../definitions/canvasKernel';

export { CANVAS_CARD_PAPER_INSET };

export type CanvasCardMaterial = CanvasAppearance['material'];

/**
 * 卡片外框的唯一真源：纸面贴图、投影、选中描边与 DOM 叠层（编辑器、文档详情）共用，编辑态与选中态在各缩放下一致。
 * 卡片几何矩形四周留出 PAPER_INSET 给纸面阴影，看得见的纸面内缩这么多、圆角为 CORNER_RADIUS。长度为世界坐标。
 * PAPER_INSET 定义在共享几何里，因为连线端点（后端检查与导出也算）要停在同一条纸边上。
 */
export const CANVAS_CARD_CORNER_RADIUS = {
  paper: 0,
  card: 8,
} as const satisfies Readonly<Record<CanvasCardMaterial, number>>;

/**
 * 选中描边，向外画在以 inset 内缩、radius 为圆角的矩形上；inset、radius 为世界坐标，width 为屏幕 CSS px。
 * 直角（paper）与圆角（card）共用同一套贴边细线、投影与发丝边框，仅四角曲率不同（0px vs 8px）。
 */
export interface CanvasSelectionOutline {
  readonly inset: number;
  readonly radius: number;
  readonly width: number;
}
export const CANVAS_SELECTION_OUTLINE = {
  paper: {
    inset: CANVAS_CARD_PAPER_INSET,
    radius: CANVAS_CARD_CORNER_RADIUS.paper,
    width: 1.5,
  },
  card: {
    inset: CANVAS_CARD_PAPER_INSET,
    radius: CANVAS_CARD_CORNER_RADIUS.card,
    width: 1.5,
  },
} as const satisfies Readonly<Record<CanvasCardMaterial, CanvasSelectionOutline>>;

/**
 * 选中描边中线离卡片几何边的内缩距离（世界坐标，向外为负）。连线圆点等压在边上的控件按它摆放，
 * 任何缩放下都落在描边正中；卡片材质下也就是看得见的卡边。
 */
export function canvasSelectionOutlineCenter(material: CanvasCardMaterial, zoom: number): number {
  const outline = CANVAS_SELECTION_OUTLINE[material];
  return outline.inset - outline.width / 2 / zoom;
}

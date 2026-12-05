import type { CanvasMessageKey } from '../../localization';

/** 一条排列命令：值交给页面命令表执行，文案与图标按键现取。 */
export interface CanvasArrangeItem {
  readonly value: string;
  readonly label: CanvasMessageKey;
  readonly icon: string;
}
/** 六种对齐；多选浮条的“对齐与分布”下拉与右键菜单的“对齐”子菜单共用这一份，两处不会对不上。 */
export const CANVAS_ALIGNMENT_ITEMS: readonly CanvasArrangeItem[] = [
  { value: 'left', label: 'canvas.menu.alignLeft', icon: 'align:left' },
  { value: 'center-x', label: 'canvas.menu.alignCenterX', icon: 'align:center-x' },
  { value: 'right', label: 'canvas.menu.alignRight', icon: 'align:right' },
  { value: 'top', label: 'canvas.menu.alignTop', icon: 'align:top' },
  { value: 'center-y', label: 'canvas.menu.alignCenterY', icon: 'align:center-y' },
  { value: 'bottom', label: 'canvas.menu.alignBottom', icon: 'align:bottom' },
];
/** 两种等距分布；至少三张才有“间距”可言，入口在少于三张时置灰。 */
export const CANVAS_DISTRIBUTION_ITEMS: readonly CanvasArrangeItem[] = [
  { value: 'distribute-x', label: 'canvas.menu.distributeX', icon: 'distribute:x' },
  { value: 'distribute-y', label: 'canvas.menu.distributeY', icon: 'distribute:y' },
];

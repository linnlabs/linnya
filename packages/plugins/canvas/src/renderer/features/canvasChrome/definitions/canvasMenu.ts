import type { CanvasColor } from '@plugin/canvas/shared';
import type { CanvasSwatchKind } from './canvasSwatch';

/**
 * 菜单锚点，视口坐标。按钮菜单取按钮矩形；右键菜单取指针位置（宽高为 0）。
 * align 决定菜单与锚点哪一侧对齐：start 左对齐，end 右对齐。
 */
export interface CanvasMenuAnchor {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly align: 'start' | 'end';
}

/**
 * 菜单里的颜色子菜单改由共用取色面板呈现：面板画哪种色、当前是哪个颜色、选中后变成哪个菜单值。
 * 值仍走菜单原来的 select，命令表不用为面板另开入口。
 */
export interface CanvasMenuColorPicker<Value> {
  readonly label: string;
  readonly kind: CanvasSwatchKind;
  readonly current: CanvasColor | null;
  readonly toValue: (color: CanvasColor) => Value;
}

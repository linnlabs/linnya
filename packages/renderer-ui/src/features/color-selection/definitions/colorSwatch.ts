export type ColorSwatchShape = 'square' | 'round';

export interface ColorSwatchOption {
  readonly value: string;
  /** 颜色名称：悬停提示与读屏名称。 */
  readonly label: string;
  /** 任意 CSS 颜色，色块画的就是选中后的实际颜色。 */
  readonly color: string;
  /** 色块描边；不传时用中性细线，保证与面板底色接近的颜色也看得见。 */
  readonly edgeColor?: string;
}

/** 放在第一格的“没有颜色”：给了 color 就按实际默认色画（如默认文字色），不给则画斜线。 */
export interface ColorSwatchEmptyOption {
  readonly label: string;
  readonly color?: string;
}

export interface ColorSwatchGridProps {
  readonly options: readonly ColorSwatchOption[];
  /** 当前颜色。null 表示没有颜色，标在第一格；undefined 表示选中内容颜色不一致，不标当前项。 */
  readonly modelValue?: string | null;
  readonly label: string;
  /** round 表示文字、图标和线条的颜色，square 表示背景与填充。 */
  readonly shape?: ColorSwatchShape;
  readonly emptyOption?: ColorSwatchEmptyOption;
  readonly disabled?: boolean;
  /** 放进弹出面板时，打开后焦点直接落在当前色块，方向键马上可用。 */
  readonly autofocus?: boolean;
}

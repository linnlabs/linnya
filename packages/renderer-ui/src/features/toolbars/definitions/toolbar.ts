import type { PopoverInset } from '../../popover';
import type { CustomSelectOption, CustomSelectOptionValue } from '../../select-menu';

/** 坐标属于调用方的定位容器；组件不读取业务选区或改变滚动布局。 */
export interface FloatingToolbarPosition {
  readonly top: number;
  readonly left: number;
}

export interface FloatingToolbarProps {
  readonly show: boolean;
  readonly position: FloatingToolbarPosition;
}

export interface ToolbarButtonProps {
  readonly label: string;
  readonly active?: boolean;
  readonly disabled?: boolean;
}

export interface ToolbarColorSymbolProps {
  readonly kind: 'text' | 'background';
  /** 调用方解析内容颜色；包内不认识业务颜色 token 或保存格式。 */
  readonly color: string;
}

export interface ToolbarColorButtonProps extends ToolbarButtonProps, ToolbarColorSymbolProps {
  readonly expanded: boolean;
}

/** 菜单沿触发按钮的哪条边对齐；靠右的按钮（如“更多”）用 end，菜单不伸出工具条右沿。 */
export type ToolbarMenuAlign = 'start' | 'end';

export interface ToolbarMenuButtonProps<Value extends CustomSelectOptionValue = CustomSelectOptionValue> {
  readonly label: string;
  /** 悬停提示；默认与 label 相同，需要附带快捷键或禁用原因时另给。 */
  readonly tooltip?: string;
  /** 菜单项；用 panel 插槽放自绘面板（如色板）时省略。 */
  readonly options?: readonly CustomSelectOption<Value>[];
  readonly modelValue?: Value | null;
  readonly showSelectedCheckmark?: boolean;
  /** 菜单最小宽度，像素写法，例如 '160px'。 */
  readonly minWidth?: string;
  readonly disabled?: boolean;
  /** 按钮所代表的状态已生效时常亮（如光标在标题里时的标题按钮）；菜单打开期间总是亮。 */
  readonly active?: boolean;
  readonly align?: ToolbarMenuAlign;
  /** 图标本身已表示“更多”时不画下拉箭头。 */
  readonly arrow?: boolean;
  /** panel 插槽的外沿档位；放 `ColorPickerPanel` 这类自带内边距的组件时不传。 */
  readonly panelInset?: PopoverInset;
}

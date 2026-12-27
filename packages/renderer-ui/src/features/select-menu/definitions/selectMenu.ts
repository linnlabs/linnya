import type { Component, CSSProperties, Ref } from 'vue';

export type CustomSelectOptionValue = string | number | boolean;

export type CustomSelectValue = CustomSelectOptionValue | null;

export type CustomSelectSemanticRole = 'listbox' | 'menu';

export type CustomSelectVariant = 'default' | 'minimal';

export type CustomSelectOptionVariant = 'default' | 'warning' | 'danger';

/** 选项标签放不下时：完整显示、末尾省略、中间省略（文件名、文档名等结尾有区分度的名称）、悬停滚动。 */
export type CustomSelectOptionLabelOverflow = 'visible' | 'ellipsis' | 'middle-ellipsis' | 'marquee-on-hover';

export type CustomSelectOptionsMotionDirection = 'down' | 'up';
/** 面板左沿对齐触发器（start）还是右沿对齐（end）；右对齐用于放在行尾的图标菜单。 */
export type CustomSelectOptionsAlign = 'start' | 'end';

export type TextPopoverPlacement = 'auto' | 'top' | 'bottom' | 'left' | 'right';

export type TextPopoverTriggerMode = 'click' | 'hover';

export type DropdownElementReference = HTMLElement | Ref<HTMLElement | null> | null;

export interface CustomSelectInlineNumberInput {
  enabled: true;
  value: string | number;
  min: string | number;
  max: string | number;
  prefix?: string;
  suffix?: string;
}

export interface CustomSelectPanelItem {
  label?: string;
  value?: string;
  clickable?: boolean;
  title?: string;
  onClick?: () => void;
}

export interface CustomSelectOption<
  Value extends CustomSelectOptionValue = CustomSelectOptionValue,
> {
  value?: Value | null;
  label?: string;
  text?: string;
  icon?: string;
  iconComponent?: Component;
  rightIconComponent?: Component;
  className?: string;
  labelClassName?: string;
  iconClassName?: string;
  shortcutClassName?: string;
  disabled?: boolean;
  disabledReason?: string;
  /** 选项下方的一行说明，比如档位的含义；与 disabledReason 同排版，不参与选中。 */
  description?: string;
  /** 开启搜索时，除显示文字外还能命中这项的词（英文名、别名、内部标识），不显示出来。 */
  keywords?: readonly string[];
  selected?: boolean;
  /**
   * 开关项（自 3.41.0）：`selected` 表示开着。动作菜单里按 `menuitemcheckbox` 暴露、用 `aria-checked` 表达开关；
   * 开着时只打勾，不铺选中底色，和同一菜单里“几选一”的当前项区分开。开关项总有对勾槽位，不依赖 `showSelectedCheckmark`。
   */
  toggle?: boolean;
  /**
   * 选中后菜单保持打开（自 3.49.0），用于一次要勾几项的菜单，例如按标签筛选。
   * 只交出选中值，焦点留在这一项上；调用方随后给出的新 `options` 会同步到已展开的子菜单。
   */
  keepOpen?: boolean;
  allowDirectSelect?: boolean;
  shortcut?: string;
  variant?: CustomSelectOptionVariant;
  isGroup?: boolean;
  isSeparator?: boolean;
  isPanel?: boolean;
  isColorPicker?: boolean;
  children?: readonly CustomSelectOption<Value>[];
  inlineNumberInput?: CustomSelectInlineNumberInput;
  clickable?: boolean;
  title?: string;
  onClick?: () => void;
}

export interface CustomSelectClassNames {
  trigger?: string;
  selectedValue?: string;
  arrowIcon?: string;
  options?: string;
  optionsHeader?: string;
  submenu?: string;
  nestedSubmenu?: string;
  option?: string;
  optionLabel?: string;
  optionIcon?: string;
  optionShortcut?: string;
  optionArrow?: string;
}

export interface CustomSelectInlineNumberConfirm<
  Value extends CustomSelectOptionValue = CustomSelectOptionValue,
> {
  value: number;
  optionValue: Value | null | undefined;
}

export interface CustomSelectKeyboardNavigationInput {
  event: KeyboardEvent;
}

export interface DropdownPanelPositionStyle extends CSSProperties {
  top?: string;
  left?: string;
  right?: string;
  width?: string;
  minWidth?: string;
  maxWidth?: string;
  maxHeight?: string;
  overflow?: string;
  visibility?: CSSProperties['visibility'];
  zIndex?: CSSProperties['zIndex'];
}

/**
 * 独立浮层需要复用选择菜单的面板视觉时，只允许使用这组公开类名。
 * 业务代码不得借用 select-options 等组件内部选择器。
 */
export const DROPDOWN_SURFACE_CLASSES = {
  root: 'linnya-dropdown-surface',
  /** 自绘内容的 12px 外沿；与 `panel` 二选一。 */
  content: 'linnya-dropdown-surface--content',
  /** 不要内边距，由里面的整块内容自己铺满。只有 `root` 时是列表的 4px 外沿。 */
  panel: 'linnya-dropdown-surface--panel',
  portal: 'linnya-dropdown-surface--portal',
  minimal: 'linnya-dropdown-surface--minimal',
} as const;

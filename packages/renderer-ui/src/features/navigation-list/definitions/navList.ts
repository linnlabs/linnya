/**
 * 导航列表：侧栏入口、设置窗左侧导航、主从界面左侧的条目列表共用的一种行。
 * 组件只管外观（行高、间距、悬停、选中、焦点）；按钮、页签还是选项由调用方用 role 与 aria-* 表达，
 * 这些属性和事件原样落在行的原生 button 上。
 */
export interface NavListItemProps {
  /** 当前所在或当前选中的一项：导航高亮底色配主文字色。语义由调用方补 aria-current / aria-selected。 */
  readonly selected?: boolean;
  readonly disabled?: boolean;
}

export interface NavListItemSlots {
  /** 行首图标，18px，颜色随行；图标对辅助技术隐藏。 */
  readonly icon?: () => unknown;
  /** 名称，放不下时省略号截断。 */
  readonly default?: () => unknown;
  /** 行尾的次要信息（数量、类型、未读数），靠右、等宽数字。 */
  readonly trailing?: () => unknown;
}

export interface NavListItemExposed {
  /** 原生按钮元素，供浮层定位锚点使用。 */
  readonly element: HTMLButtonElement | null;
}

export interface NavListSlots {
  readonly default?: () => unknown;
}

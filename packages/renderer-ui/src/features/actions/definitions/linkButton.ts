/**
 * 行内文字按钮的颜色层级：
 * - inherit：继承外层文字色，悬停不变色（表格里的文件名、由行悬停驱动变色的对话标题）；
 * - secondary：静止为次级文字色，悬停提亮到主文字色（存储区“清理”、次级操作、返回）；
 * - muted：静止为三级文字色，悬停提亮到主文字色（面包屑返回父级、展开全部、返回上级、加载更多）；
 * - accent：品牌强调色（文档链接、导出、外链）。
 */
export type LinkButtonTone = 'inherit' | 'secondary' | 'muted' | 'accent';

/**
 * 下划线时机：
 * - none：不加下划线；
 * - hover：悬停时只给文字加下划线，不划在图标下面；
 * - always：静止与悬停均带下划线。
 */
export type LinkButtonUnderline = 'none' | 'hover' | 'always';

export type LinkButtonType = 'button' | 'submit' | 'reset';

export interface LinkButtonProps {
  readonly tone?: LinkButtonTone;
  readonly underline?: LinkButtonUnderline;
  readonly disabled?: boolean;
  readonly type?: LinkButtonType;
}

export interface LinkButtonSlots {
  /** 行首装饰性图标，对辅助技术隐藏。 */
  readonly icon?: () => unknown;
  readonly default?: () => unknown;
  /** 行尾装饰性图标，对辅助技术隐藏。 */
  readonly trailing?: () => unknown;
}

export interface LinkButtonExposed {
  /** 原生按钮元素，供焦点管理或浮层定位锚点使用。 */
  readonly element: HTMLButtonElement | null;
}

/**
 * 小型浮层的两档外沿：
 * - `list`：里面是一行行可点的选项，行自带内边距和悬停底色，外沿只留 4px；
 * - `content`：里面是色板、日期、表单、说明这类自绘内容，四边 12px。
 */
export type PopoverInset = 'content' | 'list';

/**
 * 外沿的类名。浮层能传 `inset` / `panelInset` 时用它们；只有两种情况把类挂在内容自己的根节点上：
 * 内容要放进不带内边距的位置（例如 CustomSelect 的 color-picker 插槽），或内容要按带外沿的框去定位二级面板。
 */
export const POPOVER_INSET_CLASSES = {
  content: 'linnya-popover-inset--content',
  list: 'linnya-popover-inset--list',
} as const satisfies Record<PopoverInset, string>;

export interface PopoverListProps {
  /** 列表的标签：需要列表语义时用 `ul` / `ol`，行再放进 `li`。 */
  readonly as?: 'div' | 'ul' | 'ol';
}

export interface PopoverRowProps {
  /**
   * 行的标签。整行就是一个动作时用默认的 `button`；行里已有勾选框、拖动柄等控件时用 `div` 或 `label`，
   * role 与 aria-* 由调用方写在行上。
   */
  readonly as?: 'button' | 'div' | 'li' | 'label';
  readonly label?: string;
  /** 第二行的次要说明；有它就是两行内容的行。 */
  readonly description?: string;
  /** 当前值。 */
  readonly selected?: boolean;
  /**
   * 键盘高亮。传了布尔值就由调用方管高亮（鼠标移动时跟过去），行不再另画悬停底色，
   * 否则指针停着时会有两行一样的底色；不传时行自己画悬停。
   */
  readonly highlighted?: boolean;
  readonly disabled?: boolean;
  /** 行尾另有按钮：整行仍可点（`activate` 事件），行尾按钮各管各的。根节点固定为 `div`。 */
  readonly split?: boolean;
}

export interface PopoverRowSlots {
  /** 行首的图标、色点、勾选框或拖动柄；直接放进来的图标取 16px。 */
  leading?: () => unknown;
  /** 换掉整段文字（两层名称、内嵌标签等）；只是名称或说明要加工时用 `label` / `description`。 */
  default?: () => unknown;
  label?: () => unknown;
  description?: () => unknown;
  /** 行尾的对勾、数量或按钮。 */
  trailing?: () => unknown;
}

/**
 * 浮层里的四种小字：
 * - `title`：整个面板的标题；
 * - `label`：一组内容的小标题，也用于结果数量这类一行说明；
 * - `note`：可换行的补充说明；
 * - `empty`：没有内容时居中的一句话。
 */
export type PopoverTextKind = 'title' | 'label' | 'note' | 'empty';

export interface PopoverTextProps {
  readonly kind: PopoverTextKind;
  readonly as?: 'div' | 'span' | 'p' | 'legend' | 'h2' | 'h3' | 'h4' | 'h5';
}

export interface PopoverFooterProps {
  readonly align?: 'start' | 'end' | 'between';
  /** 与上面的内容之间画一条细线。 */
  readonly divided?: boolean;
}

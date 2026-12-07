import type { CustomSelectOption } from '../../select-menu';

/**
 * 工具条上的一个筛选：按一个字段在给定选项里选一项。
 * 字段名、选项、“类型：文档”这类组合文字和清除的说法都由调用方给出；组件只管两种外观与菜单。
 * 选项的值和“没有筛选”时选哪一项（通常是“全部”）由调用方的筛选条件决定。
 */
export interface FilterMenuProps {
  /** 字段名，未筛选时就是按钮文字。 */
  readonly label: string;
  /** 选中项的显示文字；未筛选时为 null，按钮回到安静的字段名。 */
  readonly valueText: string | null;
  /** 已筛选时按钮上的文字，如“类型：文档”。 */
  readonly activeText: string;
  /** 清除按钮的可访问名称与悬停提示。 */
  readonly clearLabel: string;
  /** 菜单里当前打勾的选项值。 */
  readonly modelValue: string;
  readonly options: readonly CustomSelectOption<string>[];
  /**
   * 菜单宽度（像素值，默认 180px）。菜单挂到 body，渲染前就定宽，不随内容撑开；
   * 选项可能很长（例如整条文件夹路径）时传更宽的值，放不下的截断并在悬停时给出全文。
   */
  readonly menuWidth?: string;
}

/** 只能清除的筛选条件（例如保存的筛选里带来的字段条件），外观与已筛选的按钮相同。 */
export interface FilterConditionChipProps {
  readonly text: string;
  readonly clearLabel: string;
}

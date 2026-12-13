import type { CustomSelectOption } from '@linnya/renderer-ui';

/** 文件页“筛选”弹层里固定的四行；字段条件（多由 Agent 建）另成一组，只能清除。 */
export const PROJECT_OVERVIEW_FILTER_FIELDS = ['nodeType', 'modified', 'location', 'tags'] as const;
export type ProjectOverviewFilterField = (typeof PROJECT_OVERVIEW_FILTER_FIELDS)[number];

/** 对话页“筛选”弹层的三行。 */
export const PROJECT_CONVERSATION_FILTER_FIELDS = ['agent', 'activity', 'documents'] as const;
export type ProjectConversationFilterField = (typeof PROJECT_CONVERSATION_FILTER_FIELDS)[number];

/** 筛选弹层的一行：字段名 ｜ 选择框 ｜ 清除（只有设了条件才显示清除）。 */
export interface ProjectFilterPanelRow<Id extends string = string> {
  readonly id: Id;
  readonly label: string;
  readonly value: string;
  readonly options: readonly CustomSelectOption<string>[];
  readonly set: boolean;
  /**
   * 选项里不是筛选值、而是离开弹层去做别的事的动作项（文件页标签行的“管理标签…”会打开弹窗）。
   * 选中时弹层先关、焦点交回“筛选”按钮，再把值交给页面；没有动作项的行不写。
   */
  readonly actionValues?: readonly string[];
}

/** 只能清除的条件（文件页的字段条件）：界面不提供编辑，由 Backend 查询编译器求值。 */
export interface ProjectFilterPanelFixedCondition {
  readonly key: string;
  readonly text: string;
}

/** 列头菜单的动作：升序、降序，可隐藏的列另有“隐藏此列”。 */
export type ProjectTableHeaderMenuAction = 'asc' | 'desc' | 'hide';

/** 工具条“排序”菜单的选项值：选一列，或选方向。 */
export type ProjectSortMenuChoice<Key extends string> = Key | 'asc' | 'desc';

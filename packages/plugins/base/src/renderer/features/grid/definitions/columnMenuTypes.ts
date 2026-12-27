import type { BaseChoiceDisplay, BaseColumnFormat } from '@plugin/base/shared';
import type { BaseGridColumn, BaseGridRelationTargetTable } from './gridTypes';

export type GridColumnMenuActionId =
  | 'edit'
  | 'insertLeft'
  | 'insertRight'
  | 'duplicate'
  | 'hide'
  | 'freeze'
  | 'unfreeze'
  | 'delete';
export type GridColumnMenuQueryActionId = 'sortAsc' | 'sortDesc' | 'filterBy' | 'groupBy';

export interface GridColumnMenuActionItem {
  readonly id: GridColumnMenuActionId;
  readonly label: string;
  readonly danger?: boolean;
}

/** 列头菜单里勾着哪些标签；`empty` 是“为空”，和标签二选一。 */
export interface ColumnChoiceFilterState {
  readonly optionIds: readonly string[];
  readonly empty: boolean;
}

export type ColumnChoiceFilterChange =
  | { readonly kind: 'option'; readonly optionId: string }
  | { readonly kind: 'empty' }
  | { readonly kind: 'clear' };

export interface GridColumnMenuQueryActionItem {
  readonly id: GridColumnMenuQueryActionId;
  readonly label: string;
  readonly active?: boolean;
  /** 只在“按此列筛选”上：标签列能在菜单里直接勾选时的当前勾选；没有就打开工具条的筛选面板。 */
  readonly choiceFilter?: ColumnChoiceFilterState;
}

export type GridColumnGenerationAction =
  | 'createText'
  | 'createImage'
  | 'run'
  | 'configure'
  | 'stop'
  | 'retry';

/** 从菜单打开编辑列对话框时直接带到哪一节。 */
export type GridColumnEditSection = 'format' | 'options';

/**
 * 菜单里改这一列设置的命令。格式命令带的是写入后的整份设置（只含本类型认的键），
 * 和编辑列对话框走同一条写入与撤销路径。
 */
export type GridColumnSettingCommand =
  | { readonly kind: 'format'; readonly settings: BaseColumnFormat }
  | { readonly kind: 'display'; readonly choiceDisplay: BaseChoiceDisplay }
  | { readonly kind: 'editColumn'; readonly section: GridColumnEditSection };

/** 列头菜单一项被选中后要做的事。菜单按它分派，不再从选项值字符串里切出动作名。 */
export type GridColumnMenuCommand =
  | GridColumnSettingCommand
  | { readonly kind: 'manageColumnSource'; readonly sourceId: string }
  | { readonly kind: 'toggleSourceLock' }
  | { readonly kind: 'action'; readonly action: GridColumnMenuActionId }
  | { readonly kind: 'query'; readonly action: GridColumnMenuQueryActionId }
  /** 标签列在菜单里就地筛选。 */
  | { readonly kind: 'choiceFilter'; readonly change: ColumnChoiceFilterChange }
  | { readonly kind: 'generation'; readonly action: GridColumnGenerationAction }
  /** 文件列：还有等你确认的链接时，列授权栏关掉后也能从菜单确认整列。 */
  | { readonly kind: 'confirmFileLinks' }
  /** 关联列：打开它关联的那张表。 */
  | { readonly kind: 'openRelationTable'; readonly table: BaseGridRelationTargetTable };

/**
 * 关联列菜单最上面“关联到”一项要的目标表。打开菜单时才去读，读到之前是 loading。
 * 不限目标的列（没有目标标签）是 any；有目标标签却找不到表（表已删除）是 deleted。
 */
export type GridRelationTargetState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'any' }
  | { readonly kind: 'deleted' }
  | { readonly kind: 'table'; readonly table: BaseGridRelationTargetTable };

/**
 * 按类型登记的专属菜单项（菜单最上面一组）。叶子项带命令；带子菜单的父项只负责展开。
 * id 在同一列的菜单里唯一，用作选项值和样式类名后缀。
 */
export type GridColumnMenuSpecialNode =
  | {
      readonly kind: 'item';
      readonly id: string;
      readonly label: string;
      readonly command: GridColumnMenuCommand;
      /** 右侧灰色示例，例如“1,234.57”。 */
      readonly example?: string;
      readonly selected?: boolean;
      /** 开关项（例如千分位）：开着时只打勾，不铺选中底色，和“几选一”的当前项区分开。 */
      readonly toggle?: boolean;
      /** 点了会离开这张表去打开别的文档，右侧带外链图标。 */
      readonly opensElsewhere?: boolean;
    }
  | {
      readonly kind: 'submenu';
      readonly id: string;
      readonly label: string;
      readonly children: readonly GridColumnMenuSpecialNode[];
    }
  /** 只作说明、点不了的一行（例如“关联到：任意表”），置灰显示。 */
  | { readonly kind: 'note'; readonly id: string; readonly label: string }
  | { readonly kind: 'separator' };

/** 当前打开的列头菜单：锚在哪个表头、对应哪一列。 */
export interface GridOpenColumnMenu {
  readonly kind: 'column';
  readonly column: BaseGridColumn;
  readonly columnIndex: number;
  readonly isTitleColumn: boolean;
  readonly anchorEl: HTMLElement;
}

/** 没接入表格撤销历史时，列操作成功后保留的一次“撤回”入口。 */
export interface GridColumnPendingUndo {
  readonly changeId: string;
  readonly columnLabel: string;
}

export interface GridColumnMenuNotice {
  readonly isError: boolean;
  readonly text: string;
}


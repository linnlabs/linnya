import type { JsonValue } from '@app/schemas';
import type { BaseGridTaskHandler } from './tasks';
import type { BaseStrandedTasks } from './columnOperations';
import type { BaseColumnTypeId } from './columnTypes';
import { MAX_BULK_EDIT_ROWS } from './rowWindow';

/**
 * 界面 CSV 导入进入表内内存撤销栈的最大记录数（新增与更新合计）。
 * 与表格批量编辑上限一致：5,000 行以内单步内存与分片撤销耗时均在可控范围内，超大文件不保留旧值快照。
 */
export const CSV_UNDO_MAX_ROWS = MAX_BULK_EDIT_ROWS;

export interface BaseCsvUndoCreatedRow {
  readonly rowId: string;
  readonly version: number;
}

export interface BaseCsvUndoUpdatedCell {
  readonly rowId: string;
  readonly columnId: string;
  readonly beforeValue: JsonValue;
  readonly afterValue: JsonValue;
  readonly baseVersion: number;
  readonly version: number;
}

export interface BaseCsvImportUndo {
  readonly createdRows: readonly BaseCsvUndoCreatedRow[];
  readonly updatedCells: readonly BaseCsvUndoUpdatedCell[];
}

// 文件列从 CSV 建出来时只记路径；这些路径在用户确认前显示“等你确认”，不会自动去查。
export const CSV_CREATE_TYPES = [
  'text',
  'number',
  'date',
  'select',
  'multi_select',
  'file',
] as const;
export type BaseCsvCreateType = (typeof CSV_CREATE_TYPES)[number];
/**
 * 映射到百分比列的 CSV 列里，不带 % 的数怎么读：`percent` 是 25 即 25%，`fraction` 是 0.25 即 25%。
 * 两种写法都常见，导入不猜，由人或 Agent 按 CSV 列名逐列指定；带 % 的格子总按百分数读。
 */
export const CSV_PERCENT_READINGS = ['percent', 'fraction'] as const;
export type BaseCsvPercentReading = (typeof CSV_PERCENT_READINGS)[number];
export interface BaseCsvMapping {
  readonly skipInvalidRows?: boolean;
  readonly match?: string;
  readonly fields?: Readonly<Record<string, string | null>>;
  readonly createTypes?: Readonly<Record<string, BaseCsvCreateType>>;
  readonly percentPlain?: Readonly<Record<string, BaseCsvPercentReading>>;
}
/** reason 保留命令行原文。界面按 code 和事实本地化，不能从句子中解析身份。 */
export interface BaseCsvIssue {
  readonly row: number;
  readonly reason: string;
  readonly matchValue?: string | number;
  readonly column: string;
  readonly code?: string;
  /** 问题格在 CSV 中的原文。与用来定位整行的 matchValue 独立。 */
  readonly value?: string;
  readonly records?: readonly { readonly rowId: string; readonly title: string | null }[];
  /** 同文件另一条记录的序号，表头为第 1 行。 */
  readonly line?: number;
  readonly claim?: BaseGridTaskHandler;
}
export interface BaseCsvSkippedRow extends Omit<BaseCsvIssue, 'column'> {
  /** 旧断点只保存了行号与原因。新回执顶层给首个问题，多项时 issues 保留每项原文和定位。 */
  readonly column?: string;
  readonly issues?: readonly BaseCsvIssue[];
}
export interface BaseCsvPreview {
  readonly strandedTasks?: BaseStrandedTasks;
  readonly targets: readonly {
    fieldId: string;
    label: string;
    type: BaseColumnTypeId;
    unique?: boolean;
  }[];
  readonly revision: number;
  readonly count: number;
  readonly columns: readonly {
    name: string;
    fieldId: string | null;
    type: BaseColumnTypeId;
    action: 'match' | 'createOrSkip' | 'skip';
    /** 映射到百分比列、不带 % 的非空格子数。大于 0 且没指定 `percentPlain` 时不能导入。 */
    plainPercentCells: number;
  }[];
  readonly sample: readonly (readonly string[])[];
  readonly invalidCells: number;
  /** 一格可能有多种原因。issuesTotal 用于计算样例截断，冲突行数看 conflictCount。 */
  readonly issuesTotal?: number;
  readonly createdCount?: number;
  readonly updatedCount?: number;
  readonly conflictCount?: number;
  readonly matchedCount?: number;
  readonly changedCount?: number;
  readonly approvalRequiredCount?: number;
  readonly userOverwritesTotal?: number;
  readonly userOverwritesTruncated?: boolean;
  readonly userOverwrites?: readonly { row: number; matchValue: string | number; column: string }[];
  readonly skippedCells?: readonly BaseCsvIssue[];
  readonly issues: readonly BaseCsvIssue[];
}
export interface BaseCsvImportRequest extends BaseCsvMapping {
  readonly containerId: string;
  readonly text: string;
  /** 同一表内同一键只能用于相同文件及映射；断点按已提交的数据行数计。 */
  readonly key: string;
  readonly expectedRevision: number;
  readonly createColumns: readonly string[];
  readonly viewId?: string;
}

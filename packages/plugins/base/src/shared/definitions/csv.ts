import type { BaseStrandedTasks } from './columnOperations';
import type { BaseColumnTypeId } from './columnTypes';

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
export interface BaseCsvSkippedRow {
  readonly row: number;
  readonly reason: string;
  readonly matchValue?: string | number;
}
export interface BaseCsvIssue extends BaseCsvSkippedRow {
  readonly column: string;
  readonly code?: string;
}
export interface BaseCsvPreview {
  readonly strandedTasks?: BaseStrandedTasks;
  readonly targets: readonly { fieldId: string; label: string; type: BaseColumnTypeId }[];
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

import type { BaseColumnTypeId } from './columnTypes';

export const CSV_CREATE_TYPES = ['text', 'number', 'date', 'select', 'multi_select'] as const;
export type BaseCsvCreateType = (typeof CSV_CREATE_TYPES)[number];
export interface BaseCsvMapping {
  readonly fields?: Readonly<Record<string, string | null>>;
  readonly createTypes?: Readonly<Record<string, BaseCsvCreateType>>;
}
export interface BaseCsvSkippedRow { readonly row: number; readonly reason: string }
export interface BaseCsvPreview {
  readonly targets: readonly { fieldId: string; label: string; type: BaseColumnTypeId }[];
  readonly revision: number;
  readonly count: number;
  readonly columns: readonly {
    name: string;
    fieldId: string | null;
    type: BaseColumnTypeId;
    action: 'match' | 'createOrSkip' | 'skip';
  }[];
  readonly sample: readonly (readonly string[])[];
  readonly invalidCells: number;
  readonly issues: readonly { row: number; column: string; reason: string }[];
}
export interface BaseCsvImportRequest extends BaseCsvMapping {
  readonly skipInvalidRows?: boolean;
  readonly containerId: string;
  readonly text: string;
  /** 同一表内同一键只能用于相同文件及映射；断点按已提交的数据行数计。 */
  readonly key: string;
  readonly expectedRevision: number;
  readonly createColumns: readonly string[];
  readonly viewId?: string;
}

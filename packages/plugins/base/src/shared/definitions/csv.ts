import type { BaseColumnTypeId } from './columnTypes';

export interface BaseCsvPreview {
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
export interface BaseCsvImportRequest {
  readonly containerId: string;
  readonly text: string;
  /** 同一表内同一键只能用于相同文件及映射；断点按已提交的数据行数计。 */
  readonly key: string;
  readonly expectedRevision: number;
  readonly createColumns: readonly string[];
  readonly viewId?: string;
}

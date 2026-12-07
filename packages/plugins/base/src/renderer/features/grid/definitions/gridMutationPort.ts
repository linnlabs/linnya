import type { JsonValue } from '@app/schemas';

export type GridBatchCellIssueCode =
  | 'invalid_value'
  | 'readonly'
  | 'out_of_bounds'
  | 'version_conflict'
  | 'not_found'
  | 'rejected';

export interface GridBatchCellChange {
  readonly rowIndex: number;
  readonly rowId: string;
  readonly columnId: string;
  readonly expectedVersion: number;
  readonly value: JsonValue;
}

export interface GridBatchCellIssue {
  readonly rowIndex: number;
  readonly rowId: string | null;
  readonly columnId: string | null;
  readonly code: GridBatchCellIssueCode;
  readonly message: string;
}

export interface GridBatchCellReceipt {
  readonly rowId: string;
  readonly columnId: string;
  readonly version: number;
}

export interface GridBatchWriteRequest {
  readonly containerId: string;
  readonly origin: 'paste' | 'fill';
  readonly changes: readonly GridBatchCellChange[];
}

export type GridBatchWriteResult =
  | {
      readonly ok: true;
      readonly receipts: readonly GridBatchCellReceipt[];
    }
  | {
      readonly ok: false;
      readonly message: string;
      readonly issues: readonly GridBatchCellIssue[];
    };

/**
 * 网格对外提交批量变更的窄端口：网格只负责计算目标单元格与值并做前置校验，
 * 具体落库或内存持久化由宿主页面注入实现，保证原子成批（全成或全退）。
 */
export interface BaseGridMutationPort {
  writeCellBatch?(request: GridBatchWriteRequest): Promise<GridBatchWriteResult>;
}

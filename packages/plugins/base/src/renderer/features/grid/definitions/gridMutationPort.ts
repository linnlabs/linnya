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

export interface GridColumnResizeRequest {
  readonly containerId: string;
  readonly columnId: string;
  readonly width: number;
}

export interface GridColumnReorderRequest {
  readonly containerId: string;
  readonly orderedColumnIds: readonly string[];
}

export interface GridColumnHideRequest {
  readonly containerId: string;
  readonly columnId: string;
}

export interface GridInsertRowRequest {
  readonly containerId: string;
  readonly afterRowId: string | null;
}

export interface GridDeleteRowsRequest {
  readonly containerId: string;
  readonly rowIds: readonly string[];
}

export interface GridReorderRowsRequest {
  readonly containerId: string;
  readonly rowIds: readonly string[];
  readonly beforeRowId: string | null;
  readonly afterRowId: string | null;
}

export type GridStructureMutationResult<T = undefined> =
  | { readonly ok: true; readonly data?: T }
  | { readonly ok: false; readonly message: string };

/**
 * 网格对外提交批量写入与列/行结构变更的窄端口：
 * 网格只完成交互和前置规则计算，具体持久化由宿主页面或开发页注入实现。
 */
export interface BaseGridMutationPort {
  writeCellBatch?(request: GridBatchWriteRequest): Promise<GridBatchWriteResult>;
  resizeColumn?(request: GridColumnResizeRequest): Promise<GridStructureMutationResult>;
  reorderColumns?(request: GridColumnReorderRequest): Promise<GridStructureMutationResult>;
  hideColumn?(request: GridColumnHideRequest): Promise<GridStructureMutationResult>;
  insertRowBelow?(
    request: GridInsertRowRequest
  ): Promise<GridStructureMutationResult<{ readonly rowId: string }>>;
  deleteRows?(
    request: GridDeleteRowsRequest
  ): Promise<GridStructureMutationResult<{ readonly deletedCount: number }>>;
  reorderRows?(request: GridReorderRowsRequest): Promise<GridStructureMutationResult>;
}

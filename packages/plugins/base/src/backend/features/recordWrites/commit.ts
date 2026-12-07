import type {
  SemanticRecordChange,
  SemanticRecordWriteReceipt,
} from '@plugin/backend/semanticRecords';
import type { BaseRowsFor } from '../rowWindow/runtime';
export function publishCommittedRows(
  runtime: ReturnType<BaseRowsFor>,
  table: string,
  changes: readonly SemanticRecordChange[],
  receipts: readonly SemanticRecordWriteReceipt[]
) {
  runtime.events.publish(
    receipts.map(row => ({ containerId: table, rowId: row.id, version: row.revision })),
    changes.some(change => change.kind === 'trash' || change.kind === 'restore')
  );
}

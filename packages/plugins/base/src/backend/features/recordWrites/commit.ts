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
    receipts.flatMap((row, i) => {
      const change = changes[i];
      return change.kind === 'set' && row.revision === change.expectedRevision
        ? []
        : [{ containerId: table, rowId: row.id, version: row.revision }];
    }),
    changes.some(change => change.kind === 'trash' || change.kind === 'restore')
  );
}

import type {
  SemanticRecordChange,
  SemanticRecordPort,
  SemanticRecordWriteOptions,
  SemanticRecordWriteReceipt,
} from '@plugin/backend/semanticRecords';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import { createSemanticFieldPort } from '@plugin/backend/semanticFields';
import { createWorkspaceWriteTransaction } from '@plugin/backend/workspaceWriteTransaction';
import { readLayout } from '../../baseDocument/content';
import { recordTitle, titleField } from '../../rowWindow/relationTitles';
import { scanRecords } from '../../rowWindow/scanRecords';
import type { ChangedRecord } from '../definitions/recordChange';
import {
  collectReviewWrites,
  projectCopiedCells,
  projectRecordWrite,
  reviewBeforeIds,
} from '../functions/projectRecordWrites';
import type { AgentChangeRecorder } from './recordAgentChanges';

export function reviewedRecordPort(
  db: PluginSqliteDatabasePort,
  projectId: string,
  records: SemanticRecordPort,
  record: AgentChangeRecorder
): SemanticRecordPort {
  function persist(rows: readonly ChangedRecord[], copiedLabel?: string) {
    const now = Date.now();
    const byTable = new Map<string, ChangedRecord[]>();
    for (const item of rows) {
      const table = item.row.containerId;
      const batch = byTable.get(table);
      if (batch) batch.push(item);
      else byTable.set(table, [item]);
    }
    for (const [table, batch] of byTable) {
      const { columns } = readLayout(db, table);
      const title = titleField(columns);
      const labels = new Map(columns.map(column => [column.columnId, column.label]));
      const changes = batch.map(({ row, kind, fields }) => ({
        rowId: row.id,
        kind,
        title: recordTitle(row, title),
        cells: fields.map(columnId => ({
          columnId,
          label: copiedLabel ?? labels.get(columnId),
          writtenAt: records.readCellSource(row.id, columnId)?.writtenAt ?? now,
        })),
      }));
      record(db, table, changes, now);
    }
  }

  function write<T>(
    changes: readonly SemanticRecordChange[],
    commit: () => T,
    receiptsFor: (result: T) => readonly SemanticRecordWriteReceipt[] | undefined
  ): T {
    // 用同一把写锁读取前值、提交记录和登记审阅，关联新建等外层事务回滚时一起回滚。
    return createWorkspaceWriteTransaction(db, () => {
      const before = new Map([...reviewBeforeIds(changes)].map(id => [id, records.read(id)]));
      const result = commit();
      const receipts = receiptsFor(result);
      if (!receipts) return result;
      const rows: ChangedRecord[] = [];
      for (const write of collectReviewWrites(changes, receipts)) {
        const changed = projectRecordWrite(write, before.get(write.id), records.read(write.id));
        if (changed) rows.push(changed);
      }
      persist(rows);
      return result;
    })();
  }
  return {
    ...records,
    write(change: SemanticRecordChange, options?: SemanticRecordWriteOptions) {
      return write(
        [change],
        () => records.write(change, options),
        result => (result.kind === 'written' ? [result.receipt] : undefined)
      );
    },
    writeBatch(changes, options) {
      return write(
        changes,
        () => records.writeBatch(changes, options),
        result => (result.kind === 'written' ? result.receipts : undefined)
      );
    },
    duplicateField(input) {
      return createWorkspaceWriteTransaction(db, () => {
        const columnId = records.duplicateField(input);
        // 系统列的副本由 Core 补值，不是 Agent 改了这些格。
        const { list } = createSemanticFieldPort(db, projectId, input.tagId);
        if (list().find(field => field.id === columnId)?.generated) return columnId;
        const title = titleField(readLayout(db, input.containerId).columns);
        const query = { containerId: input.containerId, sort: { kind: 'manual' as const } };
        const rows = scanRecords(records, query, title ? [columnId, title] : [columnId]);
        persist(projectCopiedCells(rows, columnId), input.name);
        return columnId;
      })();
    },
  };
}

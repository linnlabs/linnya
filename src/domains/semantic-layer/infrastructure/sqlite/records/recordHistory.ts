import type Database from 'better-sqlite3';
import type { SemanticValue } from '@app/schemas/semantic-field-values';
import type {
  SemanticRecordHistoryEntry,
  SemanticRecordHistoryPage,
} from '@linnya/plugin-host-contract/backend/semanticRecords';
import { createSqliteActionLedger, type ObjectActionEntry } from '../../../../action-ledger';
import { readSemanticValueRows } from './referenceValues';

type ShownAction = SemanticRecordHistoryEntry['action'];
// 移动只改手动行序，不算改了这一行的值（多维表格中枢提案 §8.15），不进改动记录。
const SHOWN = new Set<string>(['create', 'set_props', 'trash', 'restore', 'revoke_claim'] satisfies ShownAction[]);
const isShown = (entry: ObjectActionEntry): entry is ObjectActionEntry & { action: ShownAction } =>
  SHOWN.has(entry.action);

/**
 * 改动记录由账本条目（谁、何时、改了哪些字段、改前改后版本号）和对象版本快照（每版的全部值）拼出。
 * 快照每行只留最近 50 版，更早条目的值已不在，此时只交回字段 ID，不猜旧值。
 */
export function readRecordHistory(
  db: Database.Database,
  project: string,
  id: string,
  page: { readonly limit: number; readonly before?: number }
): SemanticRecordHistoryPage {
  const raw = createSqliteActionLedger(db).listObjectActions(project, { kind: 'record', id }, page.limit, page.before);
  const entries = raw.filter(isShown);
  const revisions = new Set<number>();
  for (const entry of entries) {
    for (const ref of [entry.beforeRef, entry.afterRef]) if (ref !== null && ref !== '0') revisions.add(Number(ref));
  }
  const snapshots = readSnapshots(db, id, [...revisions]);
  const valuesAt = (ref: string | null) =>
    ref === '0' ? {} : ref === null ? undefined : snapshots.get(Number(ref));
  return {
    entries: entries.map(entry => {
      const before = valuesAt(entry.beforeRef);
      const after = valuesAt(entry.afterRef);
      return {
        entryId: entry.entryId,
        at: entry.recordedAt,
        action: entry.action,
        actor: {
          kind: entry.actorKind,
          conversationId: entry.conversationId,
          agentId: entry.agentId,
          rootAgentId: entry.rootAgentId,
          externalExecutor: entry.externalExecutor,
          pluginId: entry.pluginId,
        },
        fieldIds: entry.fieldIds,
        changes:
          before && after
            ? entry.fieldIds.map(fieldId => ({
                fieldId,
                before: before[fieldId] ?? null,
                after: after[fieldId] ?? null,
              }))
            : null,
      };
    }),
    nextBefore: raw.length === page.limit ? raw[raw.length - 1].entryId : null,
  };
}

function readSnapshots(db: Database.Database, id: string, revisions: readonly number[]) {
  if (!revisions.length) return new Map<number, Readonly<Record<string, SemanticValue>>>();
  const rows = db
    .prepare<[string, string], { id: string; revision: number; property_values: string }>(
      `SELECT object_id AS id, revision, json(property_values) AS property_values FROM semantic_published_versions
       WHERE object_kind='record' AND object_id=? AND revision IN (SELECT value FROM json_each(?))`
    )
    .all(id, JSON.stringify(revisions));
  return new Map(readSemanticValueRows(db, 'record', rows).map(({ row, values }) => [row.revision, values]));
}

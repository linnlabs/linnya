import type { DocumentTypeBackendReadDatabase } from '@plugin/backend/documentTypeBackendHook';
import type {
  SemanticRecordHistoryActor,
  SemanticRecordHistoryEntry,
} from '@plugin/backend/semanticRecords';
import { JsonValueSchema } from '@app/schemas';
import type {
  BaseRowHistory,
  BaseRowHistoryActor,
  BaseRowHistoryEntry,
} from '../../../shared/definitions/rowWindow';
import type { BaseRecordAccess } from '../../adapters/baseHost';
import type { BaseColumn, BaseLayout } from '../baseDocument/layout';
import { createCellText } from './cellText';

/**
 * 详情栏一次读最近 50 条账目（宿主每行也只留最近 50 版快照），不分页：
 * 更早的改动多半已经没有旧值可看，界面只提示“更早的已不在这里”。
 */
export const ROW_HISTORY_LIMIT = 50;

type CellText = ReturnType<typeof createCellText>;

/** 账目里的字段 ID 换成当前列；已删除的列不再显示，只剩这类改动的条目整条不显示。 */
export function readRowHistory(
  db: DocumentTypeBackendReadDatabase,
  projectId: string,
  access: BaseRecordAccess,
  layout: BaseLayout,
  containerId: string,
  rowId: string
): BaseRowHistory {
  const { records } = access;
  if (records.read(rowId)?.containerId !== containerId) throw new Error('此记录不在本表中。');
  const page = records.readHistory(rowId, { limit: ROW_HISTORY_LIMIT });
  const columns = new Map(layout.columns.map(col => [col.columnId, col]));
  const cells = createCellText(db, access);
  const entries: BaseRowHistoryEntry[] = [];
  for (const entry of page.entries) {
    const shown = entry.fieldIds.filter(id => columns.has(id));
    if (!shown.length && (entry.action === 'set_props' || entry.action === 'revoke_claim')) continue;
    entries.push({
      entryId: entry.entryId,
      at: entry.at,
      action: entry.action,
      actor: actorOf(entry.actor, access.agentName),
      columnIds: shown,
      changes: entry.changes && changesOf(entry.changes, columns, cells),
    });
  }
  return { projectId, entries, truncated: page.nextBefore !== null };
}

function changesOf(
  changes: NonNullable<SemanticRecordHistoryEntry['changes']>,
  columns: ReadonlyMap<string, BaseColumn>,
  cells: CellText
) {
  return changes.flatMap(change => {
    const col = columns.get(change.fieldId);
    if (!col) return [];
    const before = cells.text(change.before, col);
    const beforeValue = JsonValueSchema.parse(change.before);
    return [
      {
        columnId: col.columnId,
        label: col.label ?? null,
        beforeText: before.text,
        afterText: cells.text(change.after, col).text,
        before: beforeValue,
        // 旧值已不合当前列定义时不能原样写回。
        restorable: before.fits && cells.canRestore(beforeValue, col),
      },
    ];
  });
}

function actorOf(who: SemanticRecordHistoryActor, agentName: BaseRecordAccess['agentName']): BaseRowHistoryActor {
  switch (who.kind) {
    case 'user':
    case 'automation':
      return { kind: who.kind, name: null, conversationId: null };
    case 'run':
    case 'subrun':
      return {
        kind: 'agent',
        name: agentName(who.agentId) ?? agentName(who.rootAgentId),
        conversationId: who.conversationId,
      };
    case 'plugin':
      return { kind: 'plugin', name: who.pluginId, conversationId: null };
    case 'external':
      return { kind: 'external', name: who.externalExecutor, conversationId: who.conversationId };
  }
}

import { listProjectAgents, type ProjectAgentEntry } from '@plugin/backend/projectReadRuntime';
import type { DocumentTypeBackendReadDatabase } from '@plugin/backend/documentTypeBackendHook';
import type {
  SemanticRecordHistoryActor,
  SemanticRecordHistoryEntry,
  SemanticRecordValue,
} from '@plugin/backend/semanticRecords';
import { JsonValueSchema } from '@app/schemas';
import type {
  BaseRowHistory,
  BaseRowHistoryActor,
  BaseRowHistoryEntry,
} from '../../../shared/definitions/rowWindow';
import type { BaseRecordAccess } from '../../adapters/baseHost';
import { columnContext } from '../baseDocument/columns';
import type { BaseColumn, BaseLayout } from '../baseDocument/layout';
import { baseColumnTypes } from '../columnTypes';
import { formatNumberCell } from './presentation';
import { relationTitles } from './relationTitles';

/**
 * 详情栏一次读最近 50 条账目（宿主每行也只留最近 50 版快照），不分页：
 * 更早的改动多半已经没有旧值可看，界面只提示“更早的已不在这里”。
 */
export const ROW_HISTORY_LIMIT = 50;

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
  if (records.read(rowId)?.containerId !== containerId) throw new Error('这条记录不在这张表中。');
  const page = records.readHistory(rowId, { limit: ROW_HISTORY_LIMIT });
  const columns = new Map(layout.columns.map(col => [col.columnId, col]));
  const names = { title: relationTitles(db, records), ...createActorNames(projectId) };
  const entries: BaseRowHistoryEntry[] = [];
  for (const entry of page.entries) {
    const shown = entry.fieldIds.filter(id => columns.has(id));
    if (!shown.length && (entry.action === 'set_props' || entry.action === 'revoke_claim')) continue;
    entries.push({
      entryId: entry.entryId,
      at: entry.at,
      action: entry.action,
      actor: names.actor(entry.actor),
      columnIds: shown,
      changes: entry.changes && changesOf(entry.changes, columns, access, names),
    });
  }
  return { projectId, entries, truncated: page.nextBefore !== null };
}

function changesOf(
  changes: NonNullable<SemanticRecordHistoryEntry['changes']>,
  columns: ReadonlyMap<string, BaseColumn>,
  access: BaseRecordAccess,
  names: Names
) {
  return changes.flatMap(change => {
    const col = columns.get(change.fieldId);
    if (!col) return [];
    const before = cellText(change.before, col, access, names);
    return [
      {
        columnId: col.columnId,
        label: col.label ?? null,
        beforeText: before.text,
        afterText: cellText(change.after, col, access, names).text,
        before: JsonValueSchema.parse(change.before),
        restorable: before.fits,
      },
    ];
  });
}

/**
 * 旧值按列的当前定义显示。选项被删或列改过类型后，旧值可能已不符合当前定义：
 * 这时不硬套显示规则（会抛错），说明它已不适用，也不提供恢复。
 */
function cellText(
  value: SemanticRecordValue | null,
  col: BaseColumn,
  access: BaseRecordAccess,
  names: Names
): { text: string; fits: boolean } {
  if (value === null) return { text: '', fits: true };
  const json = JsonValueSchema.parse(value);
  const rule = baseColumnTypes[col.type];
  const ctx = columnContext(access, col);
  if (!rule.validate(json, ctx).ok) return { text: '（已不适用的旧值）', fits: false };
  if (col.type === 'number' && typeof value === 'number' && col.settings)
    return { text: formatNumberCell(value, col.settings), fits: true };
  if (typeof value === 'object' && 'kind' in value) {
    // 关系旧值里的目标现在可能已回收；标题读法与网格一致，读不到时显示记录或文档 ID。
    if (value.kind === 'relation')
      return {
        text: value.targets.map(target => names.title({ target, state: 'active' })).join('、'),
        fits: true,
      };
    if (value.kind === 'assets') return { text: `${value.assetIds.length} 张图片`, fits: true };
    if (value.kind === 'actor' && value.actor.kind === 'agent') {
      const name = names.agent(value.actor.id);
      if (name) return { text: name, fits: true };
    }
  }
  return { text: rule.displayText(json, ctx), fits: true };
}

type Names = { title: ReturnType<typeof relationTitles> } & ReturnType<typeof createActorNames>;

/** Agent 名按项目目录取当前显示名，同一次读取只查一次。 */
function createActorNames(projectId: string) {
  let agents: readonly ProjectAgentEntry[] | undefined;
  const agentName = (id: string | null) => {
    if (!id) return null;
    agents ??= listProjectAgents(projectId);
    return agents.find(agent => agent.id === id)?.displayName ?? null;
  };
  const actor = (who: SemanticRecordHistoryActor): BaseRowHistoryActor => {
    switch (who.kind) {
      case 'user':
        return { kind: 'user', name: null, conversationId: null };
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
  };
  return { actor, agent: agentName };
}

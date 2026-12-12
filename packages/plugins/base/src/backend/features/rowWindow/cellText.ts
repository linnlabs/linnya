import { listProjectAgents, type ProjectAgentEntry } from '@plugin/backend/projectReadRuntime';
import type { DocumentTypeBackendReadDatabase } from '@plugin/backend/documentTypeBackendHook';
import type { SemanticRecordValue } from '@plugin/backend/semanticRecords';
import { JsonValueSchema, type JsonValue } from '@app/schemas';
import type { BaseRecordAccess } from '../../adapters/baseHost';
import { columnContext } from '../baseDocument/columns';
import type { BaseColumn } from '../baseDocument/layout';
import { baseColumnTypes } from '../columnTypes';
import { formatNumberCell } from './presentation';
import { relationTitles } from './relationTitles';

/**
 * 详情栏里不在网格窗口中的格子（改动记录的旧值、被引用来源行的摘要列）按这里换成一行文字。
 * 关系显示目标标题，图片显示张数，Agent 执行人显示当前名称；同一次读取内标题和 Agent 名只查一次。
 * 值不合当前列定义时（选项已删、列改过类型）不硬套显示规则（会抛错），交回 fits=false 由调用方说明。
 */
export function createCellText(
  db: DocumentTypeBackendReadDatabase,
  projectId: string,
  access: BaseRecordAccess
) {
  const title = relationTitles(db, access.records);
  const agentName = createAgentNames(projectId);
  function text(value: SemanticRecordValue | null, col: BaseColumn): { text: string; fits: boolean } {
    if (value === null) return { text: '', fits: true };
    const json = JsonValueSchema.parse(value);
    const rule = baseColumnTypes[col.type];
    const ctx = columnContext(access, col);
    const label = rule.storedLabel(json, ctx);
    if (label === undefined) return { text: '（已不适用的旧值）', fits: false };
    if (col.type === 'number' && typeof value === 'number' && col.settings)
      return { text: formatNumberCell(value, col.settings), fits: true };
    if (typeof value === 'object' && 'kind' in value) {
      // 关系里的目标现在可能已回收；标题读法与网格一致，读不到时显示记录或文档 ID。
      if (value.kind === 'relation')
        return {
          text: value.targets.map(target => title({ target, state: 'active' })).join('、'),
          fits: true,
        };
      if (value.kind === 'assets') return { text: `${value.assetIds.length} 张图片`, fits: true };
      if (value.kind === 'actor' && value.actor.kind === 'agent') {
        const name = agentName(value.actor.id);
        if (name) return { text: name, fits: true };
      }
    }
    return { text: label, fits: true };
  }
  // 历史里的值可以显示，但恢复会新写一笔，仍须满足当前列的写入规则。
  function canRestore(value: JsonValue, col: BaseColumn) {
    return baseColumnTypes[col.type].validate(value, columnContext(access, col)).ok;
  }
  return { text, agentName, canRestore };
}

/** Agent 名按项目目录取当前显示名，同一次读取只查一次。 */
function createAgentNames(projectId: string) {
  let agents: readonly ProjectAgentEntry[] | undefined;
  return (id: string | null) => {
    if (!id) return null;
    agents ??= listProjectAgents(projectId);
    return agents.find(agent => agent.id === id)?.displayName ?? null;
  };
}

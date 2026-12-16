import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import type { SemanticRecordRelationTarget } from '@plugin/backend/semanticRecords';
import {
  readWorkspaceDocumentIdentity,
  readWorkspaceDocumentLocation,
} from '@plugin/backend/workspaceDocumentProjection';
import type { BaseRecordAccess } from '../../adapters/baseHost';
import { columnContext } from '../baseDocument/columns';
import { readLayout } from '../baseDocument/content';
import { baseColumnTypes } from '../columnTypes';
import { projectRowValues } from '../rowWindow/presentation';
import { relationTitles } from '../rowWindow/relationTitles';
import { clipAgentText } from '../../shared/clipAgentText';

/** 一格文字超过这个长度就截断；完整内容用 read row 读。人物卡这类长说明在回执里给开头足够判断。 */
const fieldTextLimit = 1000;

/** 宿主给出的 path 已是 workspace:/ 地址，可直接交给 read_file 和 linnya-base。 */
const locatorOf = (db: PluginSqliteDatabasePort, id: string) =>
  readWorkspaceDocumentLocation(db, id)?.path;

/**
 * 把领取回执里的依据、产出从“只有身份”展开成可直接开工的信息。
 *
 * 交接回执附带受检目标的名称和定位信息，后续无需遍历工作区。
 * 文档给标题和 workspace 地址；表记录给所在表、行标题和各列的显示文字（按列名）。
 * 只展开宿主判为可见的活动目标，回收、悬空、不可见的目标仍只给身份和状态。
 */
export function describeHandoffTargets(
  db: PluginSqliteDatabasePort,
  access: BaseRecordAccess,
  edges: readonly SemanticRecordRelationTarget[]
) {
  const title = relationTitles(db, access.records);
  return edges.map(edge => {
    const { target, state } = edge;
    if (state !== 'active') return edge;
    if (target.kind === 'document')
      return { ...edge, title: title(edge), locator: locatorOf(db, target.id) };
    const row = access.records.read(target.id);
    const table = row && readWorkspaceDocumentIdentity(db, row.containerId);
    if (!row || table?.nodeType !== 'base') return { ...edge, title: title(edge) };
    // readLayout 展开宿主字段的列名和选项；表文档里的原始布局没有这些。
    const { columns } = readLayout(db, row.containerId);
    const { cells, presentation } = projectRowValues(row, columns, access, title);
    const fields: Record<string, string> = {};
    for (const col of columns) {
      const value = cells[col.columnId];
      if (value === null) continue;
      const text =
        presentation?.[col.columnId]?.text ??
        baseColumnTypes[col.type].displayText(value, columnContext(access, col));
      if (!text) continue;
      fields[col.label ?? col.columnId] =
        clipAgentText(text, fieldTextLimit);
    }
    return {
      ...edge,
      title: title(edge),
      table: { id: row.containerId, name: table.name, locator: locatorOf(db, row.containerId) },
      fields,
    };
  });
}

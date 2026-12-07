import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import type { SemanticRecordPort } from '@plugin/backend/semanticRecords';
import {
  listWorkspaceDocumentIds,
  readWorkspaceDocumentIdentity,
} from '@plugin/backend/workspaceDocumentProjection';
import { readLayout } from '../baseDocument/content';

export function relationTables(db: PluginSqliteDatabasePort, projectId: string) {
  return listWorkspaceDocumentIds(db, { projectId, nodeType: 'base' }).flatMap(id => {
    const node = readWorkspaceDocumentIdentity(db, id);
    return node && node.deletedAt === null ? [{ id, name: node.name }] : [];
  });
}

export function relationCandidates(
  db: PluginSqliteDatabasePort,
  projectId: string,
  records: SemanticRecordPort,
  request: { containerId: string; columnId: string; query: string }
) {
  const column = readLayout(db, request.containerId).columns.find(
    c => c.columnId === request.columnId
  );
  if (column?.type !== 'relation' || !column.targetTagId) return [];
  const matches: { kind: 'record'; id: string; title: string; subtitle: string }[] = [];
  const text = request.query.trim();
  // 目标由字段定义决定；客户端不能用另一个表 ID 扩大搜索范围。
  for (const table of relationTables(db, projectId)) {
    const layout = readLayout(db, table.id);
    const tags = layout.tableTagId ? [layout.tableTagId] : layout.columns.map(c => c.tagId);
    if (!tags.includes(column.targetTagId)) continue;
    const title = layout.columns.find(c => c.type === 'text');
    if (text && !title) continue;
    const result = records.readWindow({
      query: {
        containerId: table.id,
        sort: { kind: 'manual' },
        where:
          text && title ? [{ kind: 'contains', fieldId: title.columnId, value: text }] : undefined,
      },
      fieldIds: title ? [title.columnId] : [],
      limit: 50 - matches.length,
    });
    if (result.kind !== 'page') throw new Error('无法读取关系候选行。');
    for (const row of result.rows) {
      const value = title && row.values[title.columnId];
      matches.push({
        kind: 'record',
        id: row.id,
        title: typeof value === 'string' && value ? value : row.id,
        subtitle: table.name,
      });
    }
    if (matches.length === 50) break;
  }
  return matches;
}

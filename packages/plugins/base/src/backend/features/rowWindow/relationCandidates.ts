import { titleField, recordTitle } from './relationTitles';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import type { SemanticRecordPort } from '@plugin/backend/semanticRecords';
import {
  listWorkspaceDocumentIds,
  readWorkspaceDocumentIdentity,
} from '@plugin/backend/workspaceDocumentProjection';
import { readLayout } from '../baseDocument/content';

export function relationTables(
  db: PluginSqliteDatabasePort,
  projectId: string,
  field?: { containerId: string; columnId: string }
) {
  const tag =
    field &&
    readLayout(db, field.containerId).columns.find(
      c => c.columnId === field.columnId && c.type === 'relation'
    )?.targetTagId;
  return listWorkspaceDocumentIds(db, { projectId, nodeType: 'base' }).flatMap(id => {
    const node = readWorkspaceDocumentIdentity(db, id);
    if (field && !acceptsRelationTable(readLayout(db, id), tag)) return [];
    return node && node.deletedAt === null ? [{ id, name: node.name }] : [];
  });
}

export function acceptsRelationTable(
  layout: ReturnType<typeof readLayout>,
  tag: string | undefined
) {
  return (
    !!tag &&
    (layout.tableTagId ? layout.tableTagId === tag : layout.columns.some(c => c.tagId === tag))
  );
}

function documentCandidates(db: PluginSqliteDatabasePort, projectId: string, query: string) {
  const text = query.trim().toLocaleLowerCase();
  const matches = [];
  for (const nodeType of ['document', 'canvas', 'presentation']) {
    for (const id of listWorkspaceDocumentIds(db, { projectId, nodeType })) {
      const node = readWorkspaceDocumentIdentity(db, id);
      if (node && node.deletedAt === null && node.name.toLocaleLowerCase().includes(text))
        matches.push({ kind: 'document' as const, id, title: node.name, subtitle: nodeType });
      if (matches.length === 50) return matches;
    }
  }
  return matches;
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
  if (column?.type !== 'relation') return [];
  if (!column.targetTagId) return documentCandidates(db, projectId, request.query);
  const matches: { kind: 'record'; id: string; title: string; subtitle: string }[] = [];
  const text = request.query.trim();
  // 目标由字段定义决定；客户端不能用另一个表 ID 扩大搜索范围。
  for (const table of relationTables(db, projectId)) {
    const layout = readLayout(db, table.id);
    if (!acceptsRelationTable(layout, column.targetTagId)) continue;
    const title = titleField(layout.columns);
    if (text && !title) continue;
    const result = records.readWindow({
      query: {
        containerId: table.id,
        sort: { kind: 'manual' },
        where: text && title ? [{ kind: 'contains', fieldId: title, value: text }] : undefined,
      },
      fieldIds: title ? [title] : [],
      limit: 50 - matches.length,
    });
    if (result.kind !== 'page') throw new Error('无法读取关系候选行。');
    for (const row of result.rows) {
      matches.push({
        kind: 'record',
        id: row.id,
        title: recordTitle(row, title) ?? row.id,
        subtitle: table.name,
      });
    }
    if (matches.length === 50) break;
  }
  return matches;
}

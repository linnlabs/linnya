import { titleField, recordTitle, untitledRecordName } from './relationTitles';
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

/** 候选上限：选择器一次只列这么多，靠继续打字缩小。 */
const candidateLimit = 50;

function documentCandidates(
  db: PluginSqliteDatabasePort,
  projectId: string,
  query: string,
  limit: number
) {
  const text = query.trim().toLocaleLowerCase();
  const matches = [];
  for (const nodeType of ['document', 'canvas', 'presentation']) {
    for (const id of listWorkspaceDocumentIds(db, { projectId, nodeType })) {
      const node = readWorkspaceDocumentIdentity(db, id);
      if (node && node.deletedAt === null && node.name.toLocaleLowerCase().includes(text))
        matches.push({ kind: 'document' as const, id, title: node.name, subtitle: nodeType });
      if (matches.length === limit) return matches;
    }
  }
  return matches;
}

function recordCandidates(
  db: PluginSqliteDatabasePort,
  projectId: string,
  records: SemanticRecordPort,
  query: string,
  tag: string | undefined,
  limit: number,
  excludeRowId: string | undefined
) {
  const matches: { kind: 'record'; id: string; title: string; subtitle: string }[] = [];
  const text = query.trim();
  // 目标由字段定义决定；客户端不能用另一个表 ID 扩大搜索范围。
  for (const table of relationTables(db, projectId)) {
    const layout = readLayout(db, table.id);
    if (tag && !acceptsRelationTable(layout, tag)) continue;
    const title = titleField(layout.columns);
    if (text && !title) continue;
    const result = records.readWindow({
      query: {
        containerId: table.id,
        sort: { kind: 'manual' },
        where: text && title ? [{ kind: 'contains', fieldId: title, value: text }] : undefined,
      },
      fieldIds: title ? [title] : [],
      // 多取一条：正在编辑的记录会被去掉，不能因此少给一条候选。
      limit: limit - matches.length + (excludeRowId ? 1 : 0),
    });
    if (result.kind !== 'page') throw new Error('无法读取关系候选行。');
    for (const row of result.rows) {
      if (row.id === excludeRowId) continue;
      if (matches.length === limit) break;
      matches.push({
        kind: 'record',
        id: row.id,
        title: recordTitle(row, title) ?? untitledRecordName,
        subtitle: table.name,
      });
    }
    if (matches.length === limit) break;
  }
  return matches;
}

/**
 * 关系格选择器的候选。
 *
 * 字段限定了目标标签时只列那一类记录；不限目标的字段（建列时选“项目里的文档和记录”）
 * 同时列项目文档和本项目所有表的记录。任务的依据常常一半是文档（章纲）、一半是记录（人物卡），
 * 同一个关系列可选择文档和记录，任务依据无须拆成多个字段。
 * 编辑某条记录时不列它自己：父项、前置任务指向自身没有意义，前置任务指向自身还会让任务永远领不了。
 * 筛选条件里选目标没有当前记录，不传 `rowId`。
 * 两类合起来仍只给 50 条：记录至少留一半位置，避免文档多的项目里空查询看不到任何记录。
 */
export function relationCandidates(
  db: PluginSqliteDatabasePort,
  projectId: string,
  records: SemanticRecordPort,
  request: { containerId: string; columnId: string; query: string; rowId?: string }
) {
  const column = readLayout(db, request.containerId).columns.find(
    c => c.columnId === request.columnId
  );
  if (column?.type !== 'relation') return [];
  if (column.targetTagId)
    return recordCandidates(
      db,
      projectId,
      records,
      request.query,
      column.targetTagId,
      candidateLimit,
      request.rowId
    );
  const documents = documentCandidates(db, projectId, request.query, candidateLimit);
  const rows = recordCandidates(
    db,
    projectId,
    records,
    request.query,
    undefined,
    candidateLimit,
    request.rowId
  );
  const rowCount = Math.min(
    rows.length,
    Math.max(candidateLimit / 2, candidateLimit - documents.length)
  );
  return [...documents.slice(0, candidateLimit - rowCount), ...rows.slice(0, rowCount)];
}

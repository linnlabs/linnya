import { atQueryTime } from '../../../shared/features/rowWindow/filter';
import { relationTitles } from '../rowWindow/relationTitles';
import { createHash } from 'node:crypto';
import { documentLayout } from '../../../shared/features/baseDocument/layout';
import { projectRowValues } from '../rowWindow/presentation';
import type { DocumentTypeBackendReadDatabase } from '@plugin/backend/documentTypeBackendHook';
import type { DocumentPreviewCapability } from '@plugin/backend/documentPreview';
import { baseDatabase, type OpenBaseRecords } from '../../adapters/baseHost';
import { baseColumnTypes } from '../columnTypes';
import { compileRecordQuery } from '../recordQuery';
import { readBaseContent, requireBaseProject } from './content';
import { columnContext, viewProjection } from './columns';

const previewRows = 8;
function previewInput(
  db: DocumentTypeBackendReadDatabase,
  id: string,
  open: OpenBaseRecords,
  viewId?: string
) {
  const projectId = requireBaseProject(db, id);
  const layout = documentLayout(readBaseContent(db, id));
  const access = open({ db, projectId });
  const { view, columns } = viewProjection(layout, viewId);
  const query = compileRecordQuery(layout, id, view?.order.sorts ?? [], atQueryTime(view?.filter));
  const { total, version } = access.records.count(query);
  const revisionKey = JSON.stringify([
    layout.revision,
    total,
    view?.id,
    version.dataRevision,
    version.orderRevision,
    version.definitionRevision,
  ]);
  return {
    title: relationTitles(db, access.records),
    access,
    query,
    columns,
    total,
    revisionKey,
    // 任务交付靠它判断表格交付后有没有改过：看列定义、单元格和行序。布局版本连调列宽、筛选也会加一，
    // 不能用；工作区字段定义的版本会因别的表改动而变，也不能用。
    sourceKey: JSON.stringify([
      createHash('sha256').update(JSON.stringify(layout.columns)).digest('hex'),
      version.dataRevision,
      version.orderRevision,
    ]),
    invalidReferences: view?.invalidReferences,
  };
}
function projectSmallTable(input: ReturnType<typeof previewInput>) {
  const { access, query, columns, total, revisionKey, invalidReferences } = input;
  const page = access.records.readWindow({
    query,
    fieldIds: columns.map(c => c.columnId),
    limit: previewRows,
  });
  if (page.kind !== 'page') throw new Error('无法读取引用表的行窗口。');
  const rows = page.rows.map(row => {
    const { cells, presentation } = projectRowValues(row, columns, access, input.title);
    return columns.map(col =>
      cells[col.columnId] === null
        ? ''
        : (presentation?.[col.columnId]?.text ??
          baseColumnTypes[col.type].displayText(cells[col.columnId], columnContext(access, col)))
    );
  });
  return {
    columns: columns.map(c => ({ id: c.columnId, label: c.label ?? c.columnId })),
    rows,
    sourceKey: input.sourceKey,
    invalidReferences,
    total,
    // 来源行版本不包含目标进入回收站、Agent 改名的变动，将当前小表的显示结果纳入预览缓存键。
    revisionKey: columns.some(c => ['object_refs', 'actor'].includes(baseColumnTypes[c.type].storage))
      ? `${revisionKey}:${createHash('sha256').update(JSON.stringify(rows)).digest('hex')}`
      : revisionKey,
  };
}
export function readSmallTable(
  db: DocumentTypeBackendReadDatabase,
  id: string,
  open: OpenBaseRecords,
  viewId?: string
) {
  return projectSmallTable(previewInput(db, id, open, viewId));
}
export function smallTableText(table: ReturnType<typeof readSmallTable>) {
  return [
    ...(table.invalidReferences ?? []).map(r => `失效条件：${r.label} (${r.usage})`),
    `前 ${table.rows.length} 条，共 ${table.total} 条`,
    table.columns.map(c => c.label).join('\t'),
    ...table.rows.map(r => r.map(v => v.replace(/[\t\r\n]/gu, ' ')).join('\t')),
  ].join('\n');
}
export function createBasePreview(open: OpenBaseRecords): DocumentPreviewCapability {
  return {
    sizeIndependent: true,
    getRevision({ context, documentId }) {
      const db = baseDatabase(context);
      return db
        .transaction(() => {
          const input = previewInput(db, documentId, open);
          return input.columns.some(c => c.type === 'relation')
            ? projectSmallTable(input).revisionKey
            : input.revisionKey;
        })
        .deferred();
    },
    render({ context, documentId }) {
      const db = baseDatabase(context);
      return db
        .transaction(() => {
          const table = readSmallTable(db, documentId, open);
          return {
            revisionKey: table.revisionKey,
            summary: `多维表格 · 共 ${table.total} 条`,
            detail: { format: 'text' as const, text: smallTableText(table).slice(0, 1000000) },
          };
        })
        .deferred();
    },
  };
}

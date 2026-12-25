import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import { readDisplaySnapshot } from '../columnManagement/displaySnapshot';
import { projectManagedLayout, projectFields, reconcileTaskColumns } from '../columnManagement/projection';
import { z } from 'zod';
import type { DocumentTypeBackendReadDatabase } from '@plugin/backend/documentTypeBackendHook';
import { readWorkspaceDocumentIdentity } from '@plugin/backend/workspaceDocumentProjection';
import { baseFileType } from '../../../shared/manifest/basePlugin';
import {
  contentSchema,
  storedContentSchema,
  emptyContentSchema,
  documentLayout,
  type BaseLayout,
} from '../../../shared/features/baseDocument/layout';

const contentRow = z.object({ content_json: z.string() });
export const emptyBaseDocument = emptyContentSchema.parse({ formatVersion: 1, views: [] });
export class BaseTableUnavailable extends Error {
  readonly code = 'table_unavailable';
}
export function requireBaseProject(
  db: DocumentTypeBackendReadDatabase,
  id: string,
  projectId?: string
) {
  const node = readWorkspaceDocumentIdentity(db, id);
  if (
    !node ||
    node.deletedAt !== null ||
    node.nodeType !== baseFileType.nodeType ||
    !node.projectId ||
    (projectId !== undefined && node.projectId !== projectId)
  )
    throw new BaseTableUnavailable('当前项目中未找到此表。');
  return node.projectId;
}
export function readStoredContent(db: DocumentTypeBackendReadDatabase, documentId: string) {
  const row = db
    .prepare('SELECT content_json FROM base_documents WHERE node_id = ?')
    .get(documentId);
  if (!row) throw new Error('未找到多维表格正文。');
  const raw: unknown = JSON.parse(contentRow.parse(row).content_json);
  const result = storedContentSchema.safeParse(raw);
  if (!result.success) throw new Error('当前插件无法打开此多维表格格式。');
  return result.data;
}
export function readBaseContent(db: DocumentTypeBackendReadDatabase, id: string) {
  const content = readStoredContent(db, id);
  if (content.formatVersion === 1) return content;
  return content.columns.some(c => c.tagId)
    ? readDisplaySnapshot(db, content)
    : projectFields(content, () => undefined);
}
export function readLayoutForEdit(db: PluginSqliteDatabasePort, projectId: string, id: string) {
  return reconcileTaskColumns(db, projectId, documentLayout(readStoredContent(db, id)));
}
export function readLayout(db: PluginSqliteDatabasePort, id: string): BaseLayout {
  const layout = documentLayout(readStoredContent(db, id));
  return layout.columns.some(c => c.tagId)
    ? projectManagedLayout(db, requireBaseProject(db, id), id, layout)
    : projectFields(layout, () => undefined);
}
export function projectStructure(content: z.infer<typeof contentSchema>) {
  if (content.formatVersion === 1) return '多维表格 · 尚无列';
  return [
    '多维表格 · 只读',
    ...content.columns.map(c => `${c.label ?? c.columnId} [${c.columnId}] (${c.type})`),
    ...content.views.flatMap(v => [
      `视图 ${v.name} [${v.id}]`,
      ...(v.invalidReferences ?? []).map(r => `失效条件：${r.label} [${r.columnId}] (${r.usage})`),
    ]),
  ].join('\n');
}

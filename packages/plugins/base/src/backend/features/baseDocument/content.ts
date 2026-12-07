import { z } from 'zod';
import type { DocumentTypeBackendReadDatabase } from '@plugin/backend/documentTypeBackendHook';
import { readWorkspaceDocumentIdentity } from '@plugin/backend/workspaceDocumentProjection';
import { baseFileType } from '../../../shared/manifest/basePlugin';
import {
  contentSchema,
  emptyContentSchema,
  documentLayout,
  type BaseLayout,
} from '../../../shared/features/baseDocument/layout';

const contentRow = z.object({ content_json: z.string() });
export const emptyBaseDocument = emptyContentSchema.parse({ formatVersion: 1, views: [] });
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
    throw new Error('当前项目中找不到这张表。');
  return node.projectId;
}
export function readBaseContent(db: DocumentTypeBackendReadDatabase, documentId: string) {
  const row = db
    .prepare('SELECT content_json FROM base_documents WHERE node_id = ?')
    .get(documentId);
  if (!row) throw new Error('找不到多维表格正文。');
  const raw: unknown = JSON.parse(contentRow.parse(row).content_json);
  const result = contentSchema.safeParse(raw);
  if (!result.success) throw new Error('当前插件无法打开此多维表格格式。');
  return result.data;
}
export function readLayout(db: DocumentTypeBackendReadDatabase, id: string): BaseLayout {
  return documentLayout(readBaseContent(db, id));
}
export function projectStructure(content: z.infer<typeof contentSchema>) {
  if (content.formatVersion === 1) return '多维表格 · 还没有列';
  return [
    '多维表格 · 只读',
    ...content.columns.map(c => `${c.label ?? c.columnId} [${c.columnId}] (${c.type})`),
    ...content.views.map(v => `视图 ${v.name} [${v.id}]`),
  ].join('\n');
}

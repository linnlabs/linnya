import { z } from 'zod';
import type { DocumentTypeBackendReadDatabase } from '@plugin/backend/documentTypeBackendHook';

// 骨架只会写出空视图列表，读到新版内容时必须拒绝打开和复制，不能覆盖为一张空表。
const contentSchema = z.strictObject({ formatVersion: z.literal(1), views: z.tuple([]) });
const contentRow = z.object({ content_json: z.string() });
type BaseDocumentContent = z.infer<typeof contentSchema>;
export const emptyBaseDocument: BaseDocumentContent = { formatVersion: 1, views: [] };
export const baseTextProjection = '多维表格 · 还没有列';

export function readBaseContent(
  db: DocumentTypeBackendReadDatabase,
  documentId: string
): BaseDocumentContent {
  const row = db
    .prepare('SELECT content_json FROM base_documents WHERE node_id = ?')
    .get(documentId);
  if (!row) throw new Error('找不到多维表格正文。');
  const content: unknown = JSON.parse(contentRow.parse(row).content_json);
  const result = contentSchema.safeParse(content);
  if (!result.success) throw new Error('当前插件无法打开此多维表格格式。');
  return result.data;
}

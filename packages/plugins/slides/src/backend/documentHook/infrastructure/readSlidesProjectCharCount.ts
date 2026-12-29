import type { DocumentTypeBackendProjectCharCountParams } from '@plugin/backend/documentTypeBackendHook';
import { listWorkspaceDocumentIds } from '@plugin/backend/workspaceDocumentProjection';
import { SLIDES_DOCUMENT_TYPE } from '@plugin/slides/shared/pluginMeta';
import { isRecord } from '@plugin/slides/shared/valueRecord';

/** 打开任何项目的概览都会统计字数，没有演示稿的项目也不例外，所以这里只能依赖数据库。 */
export function readSlidesProjectCharCount(params: DocumentTypeBackendProjectCharCountParams): number {
  const nodeIds = listWorkspaceDocumentIds(params.db, { projectId: params.projectId, nodeType: SLIDES_DOCUMENT_TYPE });
  if (nodeIds.length === 0) return 0;
  // Workspace 只返回节点身份；插件自行统计自己拥有的正文。
  const row = params.db.prepare(`
    SELECT COALESCE(SUM(LENGTH(deck_source)), 0) AS total
    FROM presentation_documents WHERE node_id IN (SELECT value FROM json_each(?))
  `).get(JSON.stringify(nodeIds));
  if (row === undefined) return 0;
  if (!isRecord(row) || typeof row.total !== 'number') {
    throw new Error(`Slides 项目字符统计结构异常：${params.projectId}`);
  }
  return row.total;
}

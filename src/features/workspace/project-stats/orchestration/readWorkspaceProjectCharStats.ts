import type Database from 'better-sqlite3';
import { listDocumentTypeBackendHooks } from '@plugin/backend/documentTypeBackendHook';
import { adaptDocumentTypeBackendDatabase } from '../../../../app-hosts/linnya/plugin-registry/documentTypeBackendDatabaseAdapter';
import type { ProjectCharStats } from '../definitions/workspaceProjectStats';

export function readWorkspaceProjectCharStats(params: {
  readonly db: Database.Database;
  readonly projectId: string;
}): ProjectCharStats {
  // 先按项目过滤未删除文档，再借由 idx_document_versions_node(node_id, version_number DESC)
  // 单篇点查最新 char_count，避免全库 document_versions GROUP BY 扫描其他项目与已删文档。
  const markdownRow = params.db.prepare(`
    SELECT COALESCE(SUM(
      (
        SELECT v.char_count
        FROM document_versions v
        WHERE v.node_id = wn.id
        ORDER BY v.version_number DESC
        LIMIT 1
      )
    ), 0) AS total
    FROM workspace_nodes wn
    WHERE
      wn.project_id = ?
      AND wn.deleted_at IS NULL
      AND wn.type = 'document'
  `).get(params.projectId) as { total: number } | undefined;

  // 中文说明：插件文档的 char_count 由插件定义，本 feature 只聚合稳定 hook。
  const hookDb = adaptDocumentTypeBackendDatabase(params.db);
  const pluginDocumentTotal = listDocumentTypeBackendHooks({ includeDisabled: true }).reduce(
    (total, hook) => total + (hook.readProjectCharCount?.({
      db: hookDb,
      projectId: params.projectId,
    }) ?? 0),
    0,
  );

  return {
    projectId: params.projectId,
    charCount: Number(markdownRow?.total ?? 0) + Number(pluginDocumentTotal),
  };
}

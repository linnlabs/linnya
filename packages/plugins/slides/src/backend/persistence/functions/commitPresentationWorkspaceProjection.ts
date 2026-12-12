import type { Database } from 'better-sqlite3';
import { touchWorkspaceDocument } from '@plugin/backend/workspaceDocumentProjection';
import { saveWorkspaceNodeTextSnapshot } from '@plugin/backend/workspaceRuntime';
import { SLIDES_DOCUMENT_TYPE, SLIDES_PLUGIN_ID } from '@plugin/slides/shared/pluginMeta';

/** 成功版本与失败草稿都能成为 VFS 正文，节点和停用插件后读取的快照须随正文同事务提交。 */
export function commitPresentationWorkspaceProjection(
  db: Database,
  nodeId: string,
  text: string,
  updatedAt: number,
): void {
  touchWorkspaceDocument(db, nodeId, updatedAt);
  saveWorkspaceNodeTextSnapshot({
    db,
    nodeId,
    contentType: 'text/plain',
    text,
    sourcePluginId: SLIDES_PLUGIN_ID,
    sourceNodeType: SLIDES_DOCUMENT_TYPE,
    updatedAt,
  });
}

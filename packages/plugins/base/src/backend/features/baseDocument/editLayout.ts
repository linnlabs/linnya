import { isDeepStrictEqual } from 'node:util';
import { touchWorkspaceDocument } from '@plugin/backend/workspaceDocumentProjection';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import type { BackendPluginDocumentChangeRecorder } from '@plugin/backend/documentChange';
import { createWorkspaceWriteTransaction } from '@plugin/backend/workspaceWriteTransaction';
import {
  Logger,
  publishWorkspaceDocumentUpdated,
  saveWorkspaceNodeTextSnapshot,
} from '@plugin/backend/workspaceRuntime';
import { baseFileType, basePluginMeta } from '../../../shared/manifest/basePlugin';
import { projectStructure, readLayout, requireBaseProject } from './content';
import { layoutSchema, applyViewChange, type ViewChange, type BaseColumn } from './layout';

export class LayoutRevisionConflict extends Error {
  constructor(readonly currentRevision: number) {
    super(`布局版本冲突，当前版本 ${currentRevision}。`);
  }
}
type LayoutEdit = ViewChange | { kind: 'bind'; columns: readonly BaseColumn[] };
/** 绑定是字段管理接入点。写锁内重读布局，防止旧窗口覆盖别的视图改动。 */
export function editLayout(
  db: PluginSqliteDatabasePort,
  projectId: string,
  id: string,
  expectedRevision: number,
  edit: LayoutEdit,
  recordChange?: BackendPluginDocumentChangeRecorder
) {
  const saved = createWorkspaceWriteTransaction(db, () => {
    requireBaseProject(db, id, projectId);
    const layout = readLayout(db, id);
    if (layout.revision !== expectedRevision) throw new LayoutRevisionConflict(layout.revision);
    const update =
      edit.kind === 'bind' ? { columns: edit.columns } : { views: applyViewChange(layout, edit) };
    const next = layoutSchema.parse({ ...layout, ...update, revision: layout.revision + 1 });
    if (
      isDeepStrictEqual(next.views, layout.views) &&
      isDeepStrictEqual(next.columns, layout.columns)
    )
      return layout;
    const updatedAt = Date.now();
    touchWorkspaceDocument(db, id, updatedAt);
    db.prepare('UPDATE base_documents SET content_json = ? WHERE node_id = ?').run(
      JSON.stringify(next),
      id
    );
    saveWorkspaceNodeTextSnapshot({
      db,
      nodeId: id,
      text: projectStructure(next),
      updatedAt,
      contentType: 'text/plain',
      sourceNodeType: baseFileType.nodeType,
      sourcePluginId: basePluginMeta.id,
    });
    recordChange?.({
      documentId: id,
      documentType: baseFileType.nodeType,
      action: 'update',
      beforeRef: String(layout.revision),
      afterRef: String(next.revision),
    });
    return next;
  })();
  // CLI 与 Renderer 共用提交入口。布局落库后才通知，空改动不触发重新打开。
  if (saved.revision !== expectedRevision) {
    try {
      publishWorkspaceDocumentUpdated({
        projectId,
        documentId: id,
        nodeType: baseFileType.nodeType,
        mutationKind: 'incremental',
        versionNumber: saved.revision,
      });
    } catch (error) {
      new Logger('BaseDocument').error('布局已提交，文档更新通知失败', {
        documentId: id,
        error: String(error),
      });
    }
  }
  return saved;
}

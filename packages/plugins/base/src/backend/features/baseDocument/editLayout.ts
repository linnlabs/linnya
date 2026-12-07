import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import type { BackendPluginDocumentChangeRecorder } from '@plugin/backend/documentChange';
import { createWorkspaceWriteTransaction } from '@plugin/backend/workspaceWriteTransaction';
import { saveWorkspaceNodeTextSnapshot } from '@plugin/backend/workspaceRuntime';
import { baseFileType, basePluginMeta } from '../../../shared/manifest/basePlugin';
import { projectStructure, readLayout, requireBaseProject } from './content';
import {
  layoutSchema,
  applyViewChange,
  viewChangeSchema,
  type ViewChange,
  type BaseColumn,
} from './layout';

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
  return createWorkspaceWriteTransaction(db, () => {
    requireBaseProject(db, id, projectId);
    const layout = readLayout(db, id);
    if (layout.revision !== expectedRevision)
      throw new Error(`布局版本冲突，当前版本 ${layout.revision}。`);
    const update =
      edit.kind === 'bind'
        ? { columns: edit.columns }
        : { views: applyViewChange(layout, viewChangeSchema.parse(edit)) };
    const next = layoutSchema.parse({ ...layout, ...update, revision: layout.revision + 1 });
    db.prepare('UPDATE base_documents SET content_json = ? WHERE node_id = ?').run(
      JSON.stringify(next),
      id
    );
    saveWorkspaceNodeTextSnapshot({
      db,
      nodeId: id,
      text: projectStructure(next),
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
}

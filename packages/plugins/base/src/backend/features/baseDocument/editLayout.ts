import { validateViewChange } from '../recordQuery/viewConditions';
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
import {
  documentLayout,
  storedLayoutSchema,
  type BaseLayout,
} from '../../../shared/features/baseDocument/layout';
import {
  projectStructure,
  readBaseContent,
  readStoredContent,
  readLayout,
  requireBaseProject,
} from './content';
import { layoutSchema, applyViewChange, type ViewChange, type BaseColumn } from './layout';

/**
 * 布局版本对不上有两种原因，说法和下一步不同：比当前旧是别处先改了表，重新读取再改；
 * 比当前新不可能来自界面，只会是命令行调用方把版本号取错了，说成“别处改过”会误导它去反复刷新。
 */
export class LayoutRevisionConflict extends Error {
  constructor(
    readonly expectedRevision: number,
    readonly currentRevision: number
  ) {
    super(
      expectedRevision > currentRevision
        ? `提交的表格版本 ${expectedRevision} 比当前版本 ${currentRevision} 还新，版本号可能取错了；请重新读取表格结构，用当前版本重试。`
        : `表格刚在别处被修改（这次基于版本 ${expectedRevision}，当前版本 ${currentRevision}），请重新读取后再试。`
    );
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
  return commitLayout(
    db,
    projectId,
    id,
    expectedRevision,
    layout => {
      // 不能把已删除字段重新设为条件；先对活动投影验证，再只把用户修改的部分写回原布局。
      if (edit.kind !== 'bind') {
        const active = readLayout(db, id);
        layoutSchema.parse({ ...active, views: applyViewChange(active, edit) });
        edit = validateViewChange(active.columns, edit);
      }
      const update =
        edit.kind === 'bind' ? { columns: edit.columns } : { views: applyViewChange(layout, edit) };
      const next = storedLayoutSchema.parse({ ...layout, ...update });
      return { layout: next, result: undefined, changed: !isDeepStrictEqual(next, layout) };
    },
    recordChange
  ).layout;
}
/** 字段端口使用同一个 SQLite 连接。布局、Core 变更批次与撤回凭据一起落库后才发布通知。 */
export function commitLayout<T>(
  db: PluginSqliteDatabasePort,
  projectId: string,
  id: string,
  expectedRevision: number,
  mutate: (raw: BaseLayout) => {
    layout: BaseLayout;
    result: T;
    changed: boolean;
  },
  recordChange?: BackendPluginDocumentChangeRecorder
) {
  const saved = createWorkspaceWriteTransaction(db, () => {
    requireBaseProject(db, id, projectId);
    const layout = documentLayout(readStoredContent(db, id));
    if (layout.revision !== expectedRevision)
      throw new LayoutRevisionConflict(expectedRevision, layout.revision);
    const { layout: updated, result, changed } = mutate(layout);
    if (!changed) return { layout, result };
    const next = storedLayoutSchema.parse({ ...updated, revision: layout.revision + 1 });
    const updatedAt = Date.now();
    touchWorkspaceDocument(db, id, updatedAt);
    db.prepare('UPDATE base_documents SET content_json = ? WHERE node_id = ?').run(
      JSON.stringify(next),
      id
    );
    saveWorkspaceNodeTextSnapshot({
      db,
      nodeId: id,
      text: projectStructure(readBaseContent(db, id)),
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
    return { layout: next, result };
  })();
  // CLI 与 Renderer 共用提交入口。布局落库后才通知，空改动不触发重新打开。
  if (saved.layout.revision !== expectedRevision) {
    try {
      publishWorkspaceDocumentUpdated({
        projectId,
        documentId: id,
        nodeType: baseFileType.nodeType,
        mutationKind: 'incremental',
        versionNumber: saved.layout.revision,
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

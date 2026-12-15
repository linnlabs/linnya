import { randomUUID } from 'node:crypto';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import type { BackendPluginDocumentChangeRecorder } from '@plugin/backend/documentChange';
import type { BaseGridOperations } from '../../../shared/definitions/rowWindow';
import type { GridMessage } from '../../../shared/features/gridOperations/messages';
import { readLayout } from '../baseDocument/content';
import { editLayout, LayoutRevisionConflict } from '../baseDocument/editLayout';

type ViewRequest = Extract<GridMessage, { op: 'saveViewColumns' | 'saveViewSettings' }>['request'];
export function saveGridView(
  db: PluginSqliteDatabasePort,
  projectId: string,
  request: ViewRequest,
  recordChange?: BackendPluginDocumentChangeRecorder
): Awaited<ReturnType<BaseGridOperations['saveViewColumns']>> {
  const { containerId, expectedLayoutRevision } = request,
    layout = readLayout(db, containerId);
  try {
    if (layout.revision !== expectedLayoutRevision)
      throw new LayoutRevisionConflict(expectedLayoutRevision, layout.revision);
    const view = layout.views.find(v => v.id === request.viewId);
    if (!view && (request.viewId !== null || layout.views.length))
      return { ok: false, code: 'view_unavailable', message: '目标视图已变化。' };
    // 网格固定当前视图的第一列；旧视图可以有不同的标题列。
    const requestedColumns =
      'patch' in request ? request.patch.visibleColumns : request.visibleColumns;
    const visibleColumns =
      requestedColumns ??
      view?.visibleColumns ??
      layout.columns.map(c => ({ columnId: c.columnId }));
    const title = view?.visibleColumns[0]?.columnId ?? layout.columns[0]?.columnId;
    const active = new Set(layout.columns.map(c => c.columnId));
    if (
      requestedColumns &&
      (!visibleColumns.length ||
        visibleColumns[0].columnId !== title ||
        !visibleColumns.every(c => active.delete(c.columnId)))
    )
      return {
        ok: false,
        code: 'invalid_columns',
        message: '可见列须来自当前表且不能重复，标题列须保留在首位。',
      };
    const viewId = view?.id ?? randomUUID();
    const patch = 'patch' in request ? request.patch : { visibleColumns };
    const next = editLayout(
      db,
      projectId,
      containerId,
      expectedLayoutRevision,
      view
        ? { kind: 'update', id: viewId, patch }
        : {
            kind: 'add',
            view: {
              id: viewId,
              name: '表格',
              type: 'grid',
              visibleColumns,
              order: { hasSort: false, sorts: [] },
              filter: { match: 'all', conditions: [] },
              group: null,
              rowHeight: 36,
              ...patch,
            },
          },
      recordChange
    );
    return { ok: true, result: { viewId, revision: next.revision } };
  } catch (e) {
    if (e instanceof LayoutRevisionConflict)
      return { ok: false, code: 'version_conflict', message: e.message };
    throw e;
  }
}

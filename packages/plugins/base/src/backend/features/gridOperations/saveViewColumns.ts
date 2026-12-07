import { randomUUID } from 'node:crypto';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import type { BackendPluginDocumentChangeRecorder } from '@plugin/backend/documentChange';
import type { BaseGridOperations } from '../../../shared/definitions/rowWindow';
import type { GridMessage } from '../../../shared/features/gridOperations/messages';
import { readLayout } from '../baseDocument/content';
import { editLayout, LayoutRevisionConflict } from '../baseDocument/editLayout';

type ColumnRequest = Extract<GridMessage, { op: 'saveViewColumns' }>['request'];
export function saveViewColumns(
  db: PluginSqliteDatabasePort,
  projectId: string,
  request: ColumnRequest,
  recordChange?: BackendPluginDocumentChangeRecorder
): Awaited<ReturnType<BaseGridOperations['saveViewColumns']>> {
  const { containerId, expectedLayoutRevision, visibleColumns } = request,
    layout = readLayout(db, containerId);
  try {
    if (layout.revision !== expectedLayoutRevision)
      throw new LayoutRevisionConflict(layout.revision);
    const view = layout.views.find(v => v.id === request.viewId);
    if (!view && (request.viewId !== null || layout.views.length))
      return { ok: false, code: 'view_unavailable', message: '目标视图已变化。' };
    const current = new Set((view?.visibleColumns ?? layout.columns).map(c => c.columnId));
    if (
      visibleColumns.length !== current.size ||
      !visibleColumns.every(c => current.delete(c.columnId))
    )
      return {
        ok: false,
        code: 'invalid_columns',
        message: '列顺序必须包含当前可见列，且每列恰好出现一次。',
      };
    const viewId = view?.id ?? randomUUID();
    const next = editLayout(
      db,
      projectId,
      containerId,
      expectedLayoutRevision,
      view
        ? { kind: 'update', id: viewId, patch: { visibleColumns } }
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

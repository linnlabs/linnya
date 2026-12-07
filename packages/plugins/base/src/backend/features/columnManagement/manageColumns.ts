import { saveDisplaySnapshot } from './displaySnapshot';
import { readSemanticTagNames } from '@plugin/backend/semanticTags';
import { presentedType } from './projection';
import { randomUUID } from 'node:crypto';
import { createSemanticFieldPort } from '@plugin/backend/semanticFields';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import type { BackendPluginDocumentChangeRecorder } from '@plugin/backend/documentChange';
import type { BaseCommandReceipt } from '../../../shared/definitions/view';
import type {
  BaseColumnChangeResult,
  BaseColumnMutation,
  BaseColumnTypeTarget,
  BaseColumnTarget,
} from '../../../shared/definitions/columnOperations';
import type { BaseLayout, BaseColumn } from '../baseDocument/layout';
import { documentLayout } from '../../../shared/features/baseDocument/layout';
import { readStoredContent, requireBaseProject } from '../baseDocument/content';
import { commitLayout, LayoutRevisionConflict } from '../baseDocument/editLayout';
import { baseColumnTypes } from '../columnTypes';
import { rememberChange, undoColumnChange } from './changeHistory';
import { ColumnFailure, typePreview, stale } from './typePreview';

function receipt<T>(
  run: () => T,
  request: BaseColumnMutation | BaseColumnTypeTarget
): BaseCommandReceipt<T> {
  try {
    return { ok: true, result: run() };
  } catch (error) {
    if (error instanceof LayoutRevisionConflict) {
      if ('kind' in request && request.kind === 'confirm')
        return { ok: false, code: 'preview_stale', message: '表布局已变化，请重新预览。' };
      return { ok: false, code: 'version_conflict', message: error.message };
    }
    // 字段门面可能来自磁盘插件之外的宿主模块，跨包按合同错误码读取。
    if (
      typeof error === 'object' &&
      error !== null &&
      'message' in error &&
      typeof error.message === 'string' &&
      'code' in error &&
      typeof error.code === 'string'
    ) {
      const unavailable =
        error.code === 'invalid_definition' &&
        'type' in request &&
        ['relation', 'image', 'assignee', 'recurrence'].includes(request.type);
      return {
        ok: false,
        code: error.code,
        message: unavailable ? `列类型 ${request.type} 暂不可用。${error.message}` : error.message,
      };
    }
    throw error;
  }
}
function resolveField(
  db: PluginSqliteDatabasePort,
  projectId: string,
  layout: BaseLayout,
  target: BaseColumnTarget
) {
  const col = layout.columns.find(c => c.columnId === target.columnId);
  if (!col) throw new ColumnFailure('field_not_available', '字段未绑定到当前表。');
  const bindingTag = col.tagId ?? target.tagId;
  if (!bindingTag) throw new ColumnFailure('invalid_tag', '首次管理已有字段时须指定所属标签 ID。');
  const tags = readSemanticTagNames(db, target.tagId ? [bindingTag, target.tagId] : [bindingTag]);
  const tagId = tags.get(bindingTag)?.id;
  if (!tagId || (target.tagId && tags.get(target.tagId)?.id !== tagId))
    throw new ColumnFailure('invalid_tag', '请指定字段绑定所属的标签 ID。');
  const fields = createSemanticFieldPort(db, projectId, tagId);
  const field = fields.list().find(f => f.id === col.columnId);
  if (!field) throw new ColumnFailure('field_not_available', '标签中已没有这个字段。');
  return { col, field, fields, tagId };
}
export function previewColumnType(
  db: PluginSqliteDatabasePort,
  projectId: string,
  request: BaseColumnTypeTarget
) {
  return receipt(
    () =>
      db
        .transaction(() => {
          requireBaseProject(db, request.containerId, projectId);
          const layout = documentLayout(readStoredContent(db, request.containerId));
          const { col, field, fields } = resolveField(db, projectId, layout, request);
          return typePreview(fields, field, col, request.type, layout.revision);
        })
        .deferred(),
    request
  );
}
function mutate(
  db: PluginSqliteDatabasePort,
  projectId: string,
  layout: BaseLayout,
  request: BaseColumnMutation
): { layout: BaseLayout; result: Omit<BaseColumnChangeResult, 'revision'>; changed: true } {
  const table = request.containerId;
  const fieldsFor = (tag: string) => createSemanticFieldPort(db, projectId, tag);
  if (request.kind === 'undo') {
    const { columns, columnId, savedFiltersSkipped } = undoColumnChange(
      db,
      table,
      request.changeId,
      layout.columns,
      fieldsFor
    );
    return {
      layout: { ...layout, columns },
      result: { columnId, changeId: null, savedFiltersSkipped },
      changed: true,
    };
  }
  if (request.kind === 'create') {
    const viewId = request.viewId ?? layout.views[0]?.id;
    if (viewId && !layout.views.some(v => v.id === viewId))
      throw new ColumnFailure('view_unavailable', '目标视图已不存在。');
    const fields = fieldsFor(request.tagId);
    const field = fields.create({
      name: request.name,
      valueType: baseColumnTypes[request.type].storage,
      options: request.options,
      allowSimilar: request.allowSimilar,
    });
    saveDisplaySnapshot(db, fields, field.id);
    const column: BaseColumn = {
      columnId: field.id,
      type: request.type,
      label: field.name,
      tagId: request.tagId,
    };
    const views = layout.views.map(v =>
      v.id === viewId ? { ...v, visibleColumns: [...v.visibleColumns, { columnId: field.id }] } : v
    );
    return {
      layout: { ...layout, columns: [...layout.columns, column], views },
      result: { columnId: field.id, changeId: null },
      changed: true,
    };
  }
  const { col, field, fields, tagId } = resolveField(db, projectId, layout, request);
  const next: BaseColumn = { ...col, tagId, label: field.name };
  let changeId: string,
    local = false;
  switch (request.kind) {
    case 'rename':
      changeId = fields.rename(field.id, request.name, request.allowSimilar).changeId;
      next.label = request.name;
      break;
    case 'remove':
      changeId = fields.remove(field.id).changeId;
      break;
    case 'options':
      changeId = fields.updateOptions(field.id, request.options).changeId;
      break;
    case 'confirm': {
      const { type, confirmation } = request;
      if (confirmation.type !== type) stale();
      const storage = baseColumnTypes[type].storage;
      if (storage === field.valueType) {
        if (storage !== 'select' || presentedType(col, field) === type) stale();
        const preview = typePreview(fields, field, col, type, layout.revision);
        if (
          preview.impactKey !== confirmation.impactKey ||
          preview.definitionRevision !== confirmation.definitionRevision
        )
          stale();
        local = true;
        changeId = randomUUID();
      } else {
        const change = fields.confirmType(field.id, storage, confirmation);
        if (change.kind === 'preview_stale') stale();
        changeId = change.changeId;
      }
      if (type === 'select' || type === 'status') next.selectStyle = type;
      break;
    }
  }
  saveDisplaySnapshot(db, fields, field.id);
  rememberChange(db, table, changeId, col, tagId, next, local);
  return {
    layout: { ...layout, columns: layout.columns.map(c => (c === col ? next : c)) },
    result: { columnId: field.id, changeId },
    changed: true,
  };
}
export function changeColumn(
  db: PluginSqliteDatabasePort,
  projectId: string,
  request: BaseColumnMutation,
  recordChange?: BackendPluginDocumentChangeRecorder
): BaseCommandReceipt<BaseColumnChangeResult> {
  return receipt(() => {
    const saved = commitLayout(
      db,
      projectId,
      request.containerId,
      request.expectedLayoutRevision,
      layout => mutate(db, projectId, layout, request),
      recordChange
    );
    return { ...saved.result, revision: saved.layout.revision };
  }, request);
}

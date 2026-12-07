import { acceptsColumnFormat } from '../../../shared/features/columnManagement/messages';
import { isDeepStrictEqual } from 'node:util';
import { settingsSchema } from '../../../shared/features/generation/messages';
import { checkSettings } from '../generation/settings';
import { basePluginMeta } from '../../../shared/manifest/basePlugin';
import { columnReceipt } from './receipt';
import { tableTag } from './tableTag';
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
import { readLayout, readStoredContent, requireBaseProject } from '../baseDocument/content';
import { commitLayout } from '../baseDocument/editLayout';
import { baseColumnTypes } from '../columnTypes';
import { rememberChange, undoColumnChange } from './changeHistory';
import { ColumnFailure, typePreview, stale } from './typePreview';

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
  return columnReceipt(() =>
    db
      .transaction(() => {
        requireBaseProject(db, request.containerId, projectId);
        const layout = documentLayout(readStoredContent(db, request.containerId));
        const { col, field, fields } = resolveField(db, projectId, layout, request);
        return typePreview(fields, field, col, request.type, layout.revision);
      })
      .deferred()
  );
}
function mutate(
  db: PluginSqliteDatabasePort,
  projectId: string,
  layout: BaseLayout,
  request: BaseColumnMutation
): { layout: BaseLayout; result: Omit<BaseColumnChangeResult, 'revision'>; changed: boolean } {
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
    const tagId = tableTag(db, layout, request.tagId, 'new-column');
    let targetTagId: string | undefined;
    if (request.type === 'relation') {
      if (!request.targetTableId && !request.targetDocuments)
        throw new ColumnFailure('invalid_definition', '关系列需要指定目标表 ID。');
      if (request.targetTableId) {
        if (request.targetDocuments)
          throw new ColumnFailure('invalid_definition', '请选择项目文档或一张目标表。');
        requireBaseProject(db, request.targetTableId, projectId);
        targetTagId = tableTag(db, documentLayout(readStoredContent(db, request.targetTableId)));
      }
    } else if (request.targetTableId || request.targetDocuments) {
      throw new ColumnFailure('invalid_definition', '只有关系列可以指定目标表。');
    }
    const fields = fieldsFor(tagId);
    const field = fields.create({
      name: request.name,
      targetTagId,
      valueType: baseColumnTypes[request.type].storage,
      options: request.options,
      allowSimilar: request.allowSimilar,
    });
    saveDisplaySnapshot(db, fields, field.id);
    const column: BaseColumn = {
      columnId: field.id,
      type: request.type,
      label: field.name,
      tagId,
    };
    if (request.generation) {
      const active = readLayout(db, table);
      checkSettings(
        db,
        projectId,
        { ...active, columns: [...active.columns, column] },
        field.id,
        request.generation
      );
      column.generation = {
        revision: layout.revision + 1,
        settings: settingsSchema.parse(request.generation),
      };
    }
    const views = layout.views.map(v =>
      v.id === viewId ? { ...v, visibleColumns: [...v.visibleColumns, { columnId: field.id }] } : v
    );
    return {
      layout: { ...layout, columns: [...layout.columns, column], views },
      result: { columnId: field.id, changeId: null },
      changed: true,
    };
  }
  if (request.kind === 'format') {
    const col = readLayout(db, table).columns.find(c => c.columnId === request.columnId);
    if (!col) throw new ColumnFailure('field_not_available', '字段未绑定到当前表。');
    const { settings } = request;
    if (!['number', 'text'].includes(col.type) || !acceptsColumnFormat(col.type, settings))
      throw new ColumnFailure('invalid_definition', '数字格式用于数字列，单行或多行用于文字列。');
    return {
      layout: {
        ...layout,
        columns: layout.columns.map(c =>
          c.columnId === col.columnId ? { ...c, type: col.type, settings } : c
        ),
      },
      result: { columnId: col.columnId, changeId: null },
      changed: !isDeepStrictEqual(col.settings ?? {}, settings),
    };
  }
  if (request.kind === 'display') {
    const active = readLayout(db, table).columns.find(c => c.columnId === request.columnId);
    if (!active) throw new ColumnFailure('field_not_available', '字段未绑定到当前表。');
    if (active.type !== 'select' && active.type !== 'status')
      throw new ColumnFailure('invalid_definition', '只有单选和状态列可切换选项显示方式。');
    return {
      layout: {
        ...layout,
        columns: layout.columns.map(c =>
          c.columnId === active.columnId ? { ...c, choiceDisplay: request.choiceDisplay } : c
        ),
      },
      result: { columnId: active.columnId, changeId: null },
      changed: active.choiceDisplay !== request.choiceDisplay,
    };
  }
  const { col, field, fields, tagId } = resolveField(db, projectId, layout, request);
  const next: BaseColumn = { ...col, tagId, label: field.name };
  let removedBindings: BaseColumnChangeResult['removedBindings'];
  let changeId: string,
    local = false;
  switch (request.kind) {
    case 'rename':
      changeId = fields.rename(field.id, request.name, request.allowSimilar).changeId;
      next.label = request.name;
      break;
    case 'remove': {
      const before = fields.bindings(basePluginMeta.id);
      changeId = fields.remove(field.id).changeId;
      const after = fields.bindings(basePluginMeta.id);
      removedBindings = Object.entries(before)
        .filter(([role, id]) => id === field.id && !after[role])
        .map(([role, fieldId]) => ({ role, fieldId }));
      break;
    }
    case 'options':
      changeId = fields.updateOptions(field.id, request.options).changeId;
      break;
    case 'confirm': {
      const { type, confirmation } = request;
      if (confirmation.type !== type || confirmation.expectedLayoutRevision !== layout.revision)
        stale();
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
  const updated = saveDisplaySnapshot(db, fields, field.id);
  rememberChange(db, table, changeId, col, tagId, next, local);
  return {
    layout: { ...layout, columns: layout.columns.map(c => (c === col ? next : c)) },
    result: {
      columnId: field.id,
      changeId,
      removedBindings,
      ...(request.kind === 'options' && { options: updated?.options }),
    },
    changed: true,
  };
}
export function changeColumn(
  db: PluginSqliteDatabasePort,
  projectId: string,
  request: BaseColumnMutation,
  recordChange?: BackendPluginDocumentChangeRecorder
): BaseCommandReceipt<BaseColumnChangeResult> {
  return columnReceipt(() => {
    const saved = commitLayout(
      db,
      projectId,
      request.containerId,
      request.expectedLayoutRevision,
      layout => mutate(db, projectId, layout, request),
      recordChange
    );
    return { ...saved.result, revision: saved.layout.revision };
  }, request.kind === 'confirm');
}

import type { SemanticRecordPort, SemanticRecordWhere } from '@plugin/backend/semanticRecords';
import {
  acceptsColumnFormat,
  duplicateColumnInUseCode,
  duplicateColumnInUseMessage,
} from '../../../shared/features/columnManagement/messages';
import { isDeepStrictEqual } from 'node:util';
import { settingsSchema } from '../../../shared/features/generation/messages';
import { checkSettings, requireTextInputColumns } from '../generation/settings';
import { createSemanticRecordPort } from '@plugin/backend/semanticRecords';
import { taskBindings } from '../tasks/functions/resolveTaskBindings';
import { countStrandedTasks } from '../tasks/strandedTasks';
import {
  checkClaimedStatusOptions,
  checkTaskColumn,
  checkTaskConversion,
  columnOptions,
  taskSettings,
  requireNoClaims,
} from './taskColumns';
import { columnReceipt } from './receipt';
import { applyColumnRule } from './columnRules';
import { applyIngestLockChange } from '../ingest/locks';
import { tableTag } from './tableTag';
import { placeColumn } from './placeColumn';
import { saveDisplaySnapshot } from './displaySnapshot';
import { readSemanticTagNames } from '@plugin/backend/semanticTags';
import {
  withoutTaskSettings,
  activeGeneration,
  presentedType,
  projectManagedLayout,
} from './projection';
import { randomUUID } from 'node:crypto';
import {
  createRecordUniquePort,
  createSemanticFieldPort,
  type SemanticFieldPort,
} from '@plugin/backend/semanticFields';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import type { BackendPluginDocumentChangeRecorder } from '@plugin/backend/documentChange';
import type { BaseCommandReceipt } from '../../../shared/definitions/view';
import type {
  BaseColumnChangeResult,
  BaseColumnCreateSpec,
  BaseColumnMutation,
  BaseColumnTypeTarget,
  BaseColumnTarget,
  BaseRelationTargetChoice,
} from '../../../shared/definitions/columnOperations';
import type { BaseColumnTypeId } from '../../../shared/definitions/columnTypes';
import type { BaseLayout, BaseColumn } from '../baseDocument/layout';
import { documentLayout, storedLayoutSchema } from '../../../shared/features/baseDocument/layout';
import { readLayout, readLayoutForEdit, readStoredContent, requireBaseProject } from '../baseDocument/content';
import { commitLayout, LayoutRevisionConflict } from '../baseDocument/editLayout';
import { baseColumnTypes } from '../columnTypes';
import { readColumnChange, rememberChange, undoColumnChange } from './changeHistory';
import {
  assertRetypable,
  ColumnFailure,
  columnNumberToText,
  typePreview,
  stale,
} from './typePreview';
import {
  BASE_COLUMN_FORMAT_KEYS,
  BASE_SYSTEM_COLUMN_KINDS,
  isSystemColumn,
  supportsUniqueValues,
} from '../../../shared/definitions/columnTypes';
import { isChoiceDisplayColumnType } from '../../../shared/definitions/columnOperations';

/**
 * 拒绝格式设置时告诉调用方每种列能用哪些键，直接从共享表 BASE_COLUMN_FORMAT_KEYS 拼出来，
 * 给某类型加格式键时说明自动跟着变，不会和真实规则对不上。
 */
const formatKeysHint = Object.entries(BASE_COLUMN_FORMAT_KEYS)
  .filter(([, keys]) => keys.length > 0)
  .map(([type, keys]) => `${type} 可用 ${keys.join('、')}`)
  .join('；')
  .concat('；其余类型不支持格式设置。');

// 字段线程只提供窗口读取。复制列需要的写能力由主线程单独传入。
const openColumnRecords: (
  db: PluginSqliteDatabasePort,
  projectId: string
) => Pick<SemanticRecordPort, 'readWindow'> = createSemanticRecordPort;

function resolveField(
  db: PluginSqliteDatabasePort,
  projectId: string,
  layout: BaseLayout,
  target: BaseColumnTarget
) {
  const col = layout.columns.find(c => c.columnId === target.columnId);
  if (!col) throw new ColumnFailure('field_not_available', '本表中未找到此列。');
  const bindingTag = col.tagId ?? target.tagId;
  if (!bindingTag) throw new ColumnFailure('invalid_tag', '请先指定此列所属的标签。');
  const tags = readSemanticTagNames(db, target.tagId ? [bindingTag, target.tagId] : [bindingTag]);
  const tagId = tags.get(bindingTag)?.id;
  if (!tagId || (target.tagId && tags.get(target.tagId)?.id !== tagId))
    throw new ColumnFailure('invalid_tag', '请核对此列所属的标签。');
  const fields = createSemanticFieldPort(db, projectId, tagId);
  const field = fields.list().find(f => f.id === col.columnId);
  if (!field) throw new ColumnFailure('field_not_available', '此标签中未找到此列。');
  return { col, field, fields, tagId };
}
/**
 * 关系列的目标表换成宿主的目标标签。建关系列和把别的列改成关系列共用这一条规则：
 * 必须选本项目的一张表或明确不限目标，不限目标时返回 undefined；不是关系列就两项都不能带。
 */
function relationTargetTag(
  db: PluginSqliteDatabasePort,
  projectId: string,
  type: BaseColumnTypeId,
  choice: BaseRelationTargetChoice & Pick<BaseColumn, 'taskRole'>,
  source?: Pick<
    import('@plugin/backend/semanticFields').SemanticFieldDefinition,
    'valueType' | 'targetTagId'
  >
): string | undefined {
  if (type !== 'relation') {
    if (choice.targetTableId || choice.anyTarget)
      throw new ColumnFailure('invalid_definition', '仅关系列可指定目标表。');
    return undefined;
  }
  if (source?.valueType === 'object_refs') {
    if (choice.targetTableId || choice.anyTarget)
      throw new ColumnFailure('invalid_definition', '已有关系的目标表不可更改。');
    return source.targetTagId;
  }
  if (
    !choice.targetTableId &&
    !choice.anyTarget &&
    (choice.taskRole === 'inputs' || choice.taskRole === 'outputs')
  )
    return undefined;
  if (!choice.targetTableId && !choice.anyTarget)
    throw new ColumnFailure(
      'invalid_definition',
      '请选择目标表，或选择“不限目标”以关联本项目的文档和记录。'
    );
  if (!choice.targetTableId) return undefined;
  if (choice.anyTarget)
    throw new ColumnFailure('invalid_definition', '“不限目标”与指定目标表不可同时选择。');
  requireBaseProject(db, choice.targetTableId, projectId);
  return tableTag(db, documentLayout(readStoredContent(db, choice.targetTableId)));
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
        const layout = readLayoutForEdit(db, projectId, request.containerId);
        const { col, field, fields } = resolveField(db, projectId, layout, request);
        checkTaskConversion(layout, col, field, request.type, request.taskRole);
        if (col.taskRole === 'status' && request.taskRole !== 'status')
          requireNoClaims(
            openColumnRecords(db, projectId),
            request.containerId,
            readLayout(db, request.containerId).columns
          );
        return typePreview(fields, field, col, request.type, layout.revision, request.taskRole);
      })
      .deferred()
  );
}

export function findAvailableColumnName(
  db: PluginSqliteDatabasePort,
  projectId: string,
  containerId: string,
  candidates: readonly string[]
) {
  return db
    .transaction(() => {
      const layout = documentLayout(readStoredContent(db, containerId));
      const tagId = tableTag(db, layout, undefined, 'new-column');
      return createSemanticFieldPort(db, projectId, tagId).findAvailableCreateName(candidates);
    })
    .deferred();
}

export type DuplicateField = SemanticRecordPort['duplicateField'];

type Mutation =
  | Exclude<BaseColumnMutation, { kind: 'duplicate' }>
  | (Extract<BaseColumnMutation, { kind: 'duplicate' }> & { duplicateField: DuplicateField });

type Prepared = {
  confirm?: () => ReturnType<SemanticFieldPort['confirmType']>;
  undo?: () => ReturnType<SemanticFieldPort['undo']>;
};

/** 支持的类型见 supportsUniqueValues；生成列与此开关互斥。 */
function uniqueRule(type: BaseColumnTypeId, generated: boolean) {
  if (generated || !supportsUniqueValues(type))
    throw new ColumnFailure(
      'unique_unsupported',
      '此列类型不支持“不允许重复”。改型前请先关闭该设置。'
    );
  return { ignoreCase: type === 'email' };
}

function mutate(
  db: PluginSqliteDatabasePort,
  projectId: string,
  layout: BaseLayout,
  request: Mutation,
  prepared?: Prepared
): { layout: BaseLayout; result: Omit<BaseColumnChangeResult, 'revision'>; changed: boolean } {
  const table = request.containerId;
  const fieldsFor = (tag: string) => createSemanticFieldPort(db, projectId, tag);
  const checkClaims = (where?: SemanticRecordWhere) =>
    requireNoClaims(openColumnRecords(db, projectId), table, readLayout(db, table).columns, where);
  if (request.kind === 'undo') {
    const { columns, columnId, savedFiltersSkipped, removedCopy, skippedTaskRole } =
      undoColumnChange(
        db,
        table,
        request.changeId,
        layout.columns,
        fieldsFor,
        checkClaims,
        prepared?.undo
      );
    const views = removedCopy
      ? layout.views.map(view => ({
          ...view,
          visibleColumns: view.visibleColumns.filter(slot => slot.columnId !== columnId),
          ...(view.columnSlots && {
            columnSlots: view.columnSlots.filter(slot => slot.columnId !== columnId),
          }),
          ...(view.statistics && {
            statistics: Object.fromEntries(
              Object.entries(view.statistics).filter(([id]) => id !== columnId)
            ),
          }),
        }))
      : layout.views;
    const next = { ...layout, columns, views };
    if (
      removedCopy &&
      (!storedLayoutSchema.safeParse(next).success ||
        columns.some(col => {
          const settings = col.generation?.settings;
          return (
            settings?.inputColumnIds.includes(columnId) ||
            (settings?.kind === 'image' &&
              (settings.referenceColumnId === columnId || settings.referenceFieldId === columnId))
          );
        }))
    )
      throw new ColumnFailure(duplicateColumnInUseCode, duplicateColumnInUseMessage);
    return {
      layout: next,
      result: {
        columnId,
        changeId: null,
        savedFiltersSkipped,
        ...(skippedTaskRole && {
          skippedTaskRole,
          message: '本表已有同类任务列，已恢复为普通列。',
        }),
      },
      changed: true,
    };
  }
  if (request.kind === 'agentAccess') return applyColumnRule(db, layout, request);
  if (request.kind === 'ingestLock') return applyIngestLockChange(db, layout, request);
  if (request.kind === 'create') {
    const viewId = request.viewId ?? layout.views[0]?.id;
    const tagId = tableTag(db, layout, request.tagId, 'new-column');
    checkTaskColumn(layout, request.type, request.taskRole);
    const stored = columnOptions(request.options, request.taskRole);
    if (
      request.taskRole === 'prerequisites' &&
      (request.anyTarget || (request.targetTableId && request.targetTableId !== table))
    )
      throw new ColumnFailure('invalid_definition', '前置任务仅可关联本表。');
    const targetTagId =
      request.taskRole === 'prerequisites'
        ? tagId
        : relationTargetTag(db, projectId, request.type, request);
    if (request.settings && !acceptsColumnFormat(request.type, request.settings))
      throw new ColumnFailure('invalid_definition', '显示设置与此列类型不符。');
    if (
      request.placement &&
      !readLayout(db, table)
        .views.find(v => v.id === viewId)
        ?.visibleColumns.some(c => c.columnId === request.placement?.anchorColumnId)
    )
      throw new ColumnFailure('invalid_placement', '请选择当前视图中的可见列作为插入位置。');
    const fields = fieldsFor(tagId);
    const field = fields.create({
      name: request.name,
      targetTagId,
      valueType: baseColumnTypes[request.type].storage,
      // 系统列的值由 Core 在写行的同一事务里维护；建列时已有的行一并补值。
      ...(isSystemColumn(request.type) && { generated: BASE_SYSTEM_COLUMN_KINDS[request.type] }),
      options: stored.options,
      allowSimilar: request.allowSimilar,
    });
    saveDisplaySnapshot(db, fields, field.id);
    const column: BaseColumn = {
      columnId: field.id,
      type: request.type,
      label: field.name,
      tagId,
      ...taskSettings(request.taskRole, field, stored),
      ...(request.settings && { settings: request.settings }),
    };
    if (request.generation) {
      const active = readLayout(db, table);
      const withColumn = { ...active, columns: [...active.columns, column] };
      checkSettings(db, projectId, withColumn, field.id, request.generation);
      requireTextInputColumns(withColumn, request.generation);
      column.generation = {
        revision: layout.revision + 1,
        settings: settingsSchema.parse(request.generation),
      };
    }
    const views = placeColumn(layout.views, viewId, field.id, request.placement);
    return {
      layout: { ...layout, columns: [...layout.columns, column], views },
      result: { columnId: field.id, changeId: null },
      changed: true,
    };
  }
  if (request.kind === 'format') {
    const col = readLayout(db, table).columns.find(c => c.columnId === request.columnId);
    if (!col) throw new ColumnFailure('field_not_available', '本表中未找到此列。');
    const { settings } = request;
    if (BASE_COLUMN_FORMAT_KEYS[col.type].length === 0 || !acceptsColumnFormat(col.type, settings))
      throw new ColumnFailure('invalid_definition', `显示设置与此列类型不符。${formatKeysHint}`);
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
    if (!active) throw new ColumnFailure('field_not_available', '本表中未找到此列。');
    if (!isChoiceDisplayColumnType(active.type))
      throw new ColumnFailure('invalid_definition', '仅单选、多选和状态列可切换选项显示方式。');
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
  if (request.kind === 'unique') {
    const type = presentedType(col, field);
    const rule = uniqueRule(type, !!activeGeneration(col, type));
    const changed = createRecordUniquePort(db, projectId, table).set(
      tagId,
      field.id,
      request.unique ? rule : null
    );
    return {
      // 旧字段首次管理时随布局明确其标签，约束本身只保存在记录层。
      layout: col.tagId
        ? layout
        : { ...layout, columns: layout.columns.map(c => (c === col ? { ...c, tagId } : c)) },
      changed,
      result: { columnId: field.id, unique: request.unique, changeId: null },
    };
  }
  if (request.kind === 'duplicate') {
    const active = readLayout(db, table);
    const original = active.columns.find(c => c.columnId === field.id);
    if (
      !original ||
      !active.views
        .find(v => v.id === request.viewId)
        ?.visibleColumns.some(c => c.columnId === field.id)
    )
      throw new ColumnFailure('invalid_placement', '来源列须在目标视图中可见。');
    const name = `${original.label ?? field.name} 副本`;
    const columnId = request.duplicateField({
      containerId: table,
      tagId,
      fieldId: field.id,
      name,
      allowSimilar: request.allowSimilar,
    });
    const definition = saveDisplaySnapshot(db, fields, columnId);
    const column: BaseColumn = {
      columnId,
      tagId,
      label: name,
      type: original.type,
      selectStyle: original.selectStyle,
      displayType: original.displayType,
      choiceDisplay: original.choiceDisplay,
      settings: original.settings,
      ...(original.generation && {
        generation: { settings: original.generation.settings, revision: layout.revision + 1 },
      }),
    };
    const views = placeColumn(
      layout.views,
      request.viewId,
      columnId,
      { anchorColumnId: field.id, side: 'right' },
      field.id
    );
    const changeId = randomUUID();
    db.prepare(
      'INSERT INTO base_column_changes(change_id,node_id,field_id,tag_id,local_only,is_duplicate) VALUES(?,?,?,?,0,1)'
    ).run(changeId, table, columnId, tagId);
    return {
      layout: { ...layout, columns: [...layout.columns, column], views },
      result: { columnId, changeId, options: definition?.options },
      changed: true,
    };
  }
  const next: BaseColumn =
    request.kind === 'confirm' || request.kind === 'remove'
      ? { ...withoutTaskSettings(col), tagId }
      : { ...col, tagId, label: field.name };
  if (col.taskRole === 'status' && (request.kind === 'remove' || request.kind === 'confirm'))
    checkClaims();
  let options: ReturnType<typeof columnOptions> | undefined;
  let changeId: string,
    local = false;
  let retyped: { generation: BaseColumn['generation'] } | undefined;
  switch (request.kind) {
    case 'rename':
      changeId = fields.rename(field.id, request.name, request.allowSimilar).changeId;
      next.label = request.name;
      break;
    case 'remove':
      changeId = fields.remove(field.id).changeId;
      break;
    case 'options':
      options = columnOptions(request.options, col.taskRole, col);
      changeId = fields.updateOptions(field.id, options.options).changeId;
      break;
    case 'confirm': {
      const { type, confirmation } = request;
      checkTaskConversion(layout, col, field, type, request.taskRole);
      if (
        confirmation.taskRole !== request.taskRole ||
        confirmation.type !== type ||
        confirmation.expectedLayoutRevision !== layout.revision
      )
        stale();
      const storage = baseColumnTypes[type].storage;
      if (storage === field.valueType) {
        // 同存储只改本表显示（状态与单选、数字与货币/百分比/评分、文字与电话/邮箱/颜色），值不动。
        if (presentedType(col, field) === type && col.taskRole === request.taskRole) stale();
        const preview = typePreview(fields, field, col, type, layout.revision, request.taskRole);
        if (
          preview.impactKey !== confirmation.impactKey ||
          preview.definitionRevision !== confirmation.definitionRevision
        )
          stale();
        local = true;
        changeId = randomUUID();
      } else {
        const change = prepared?.confirm
          ? prepared.confirm()
          : fields.confirmType(
              field.id,
              storage,
              confirmation,
              columnNumberToText(col, field, type),
              relationTargetTag(db, projectId, type, request)
            );
        if (change.kind === 'preview_stale') stale();
        changeId = change.changeId;
      }
      if (request.taskRole) next.taskRole = request.taskRole;
      if (presentedType(col, field) === type) break;
      retyped = { generation: activeGeneration(col, presentedType(col, field)) };
      // 普通改型（即使改回旧类型）不能恢复旧指令；仅显式撤回读取这次操作的凭据。
      delete next.generation;
      // 正文保留原呈现格式及其关联目标；活动布局始终从当前字段投影目标。
      // 复制表把目标 ID 保存在正文里，清掉它会让撤回后的原始布局缺一项。
      // 记下选定的显示类型，跨存储改型后撤回也能回到它；旧的 selectStyle 并入这里。
      delete next.selectStyle;
      next.displayType = type;
      break;
    }
  }
  const updated = saveDisplaySnapshot(db, fields, field.id);
  if (options && updated && col.taskRole === 'status') {
    checkClaimedStatusOptions(field, updated, checkClaims);
    const marked = options.unclaimableOptionIds(updated.options);
    if (marked.length) next.unclaimableOptionIds = marked;
    else delete next.unclaimableOptionIds;
  }
  rememberChange(db, table, changeId, col, tagId, next, local, request.kind, retyped);
  return {
    layout: { ...layout, columns: layout.columns.map(c => (c === col ? next : c)) },
    result: {
      columnId: field.id,
      changeId,
      ...(options &&
        col.taskRole === 'status' && { unclaimableOptionIds: next.unclaimableOptionIds ?? [] }),
      ...(request.kind === 'options' && { options: updated?.options }),
    },
    changed: true,
  };
}
/** 批量建列的一列：与单列 column-add 的规格相同，表和版本由整批给出。 */
export type ColumnCreateSpec = BaseColumnCreateSpec;
/**
 * 一次建多列：同一个写事务、只升一次布局版本、只记一条文档变更。字段端口与布局共用一个 SQLite 连接，
 * 任何一列失败整批回滚，不会留下半批字段。每列仍走单列建列的同一套规则；位置锚点、生成输入只能引用
 * 已有的列，因为同批新列的 ID 要建出来才有。失败说明前加上是第几列，调用方改那一项后整批重送。
 */
export function createColumns(
  db: PluginSqliteDatabasePort,
  projectId: string,
  request: {
    containerId: string;
    expectedLayoutRevision: number;
    columns: readonly ColumnCreateSpec[];
  },
  recordChange?: BackendPluginDocumentChangeRecorder
): BaseCommandReceipt<{ columns: { columnId: string; name: string }[]; revision: number }> {
  let failing: number | undefined;
  const receipt = columnReceipt(() => {
    const saved = commitLayout(
      db,
      projectId,
      request.containerId,
      request.expectedLayoutRevision,
      layout => {
        const created: { columnId: string; name: string }[] = [];
        let next = layout;
        for (const [i, spec] of request.columns.entries()) {
          failing = i;
          const step = mutate(db, projectId, next, {
            ...spec,
            kind: 'create',
            containerId: request.containerId,
            expectedLayoutRevision: request.expectedLayoutRevision,
          });
          next = step.layout;
          created.push({ columnId: step.result.columnId, name: spec.name });
        }
        failing = undefined;
        return { layout: next, result: created, changed: true };
      },
      recordChange
    );
    return { columns: saved.result, revision: saved.layout.revision };
  });
  if (receipt.ok || failing === undefined) return receipt;
  const spec = request.columns[failing];
  return { ...receipt, message: `第 ${failing + 1} 列「${spec.name}」：${receipt.message}` };
}
export function applyColumnMutation(
  db: PluginSqliteDatabasePort,
  projectId: string,
  request: Mutation,
  recordChange?: BackendPluginDocumentChangeRecorder
): BaseCommandReceipt<BaseColumnChangeResult> {
  return columnReceipt(() => {
    const save = (prepared?: Prepared) => {
      const saved = commitLayout(
        db,
        projectId,
        request.containerId,
        request.expectedLayoutRevision,
        layout => {
          const updated = mutate(db, projectId, layout, request, prepared);
          if (request.kind === 'confirm' || request.kind === 'undo') {
            // 同存储的改型不进宿主改型流程。邮箱与普通文字切换时也要在同一事务重新判重。
            const active = projectManagedLayout(db, projectId, request.containerId, updated.layout);
            const column = active.columns.find(c => c.columnId === updated.result.columnId);
            if (column && request.kind === 'confirm') updated.result = { ...updated.result, column };
            if (column?.taskRole === 'status' && request.kind === 'confirm') {
              const bindings = taskBindings(active);
              const strandedTasks =
                bindings &&
                countStrandedTasks(
                  db,
                  openColumnRecords(db, projectId),
                  request.containerId,
                  bindings
                );
              if (strandedTasks) updated.result = { ...updated.result, strandedTasks };
            }
            if (column?.unique && column.tagId)
              createRecordUniquePort(db, projectId, request.containerId).set(
                column.tagId,
                column.columnId,
                uniqueRule(column.type, !!column.generation)
              );
          }
          return updated;
        },
        recordChange
      );
      return { ...saved.result, revision: saved.layout.revision };
    };
    if (request.kind !== 'confirm' && request.kind !== 'undo') return save();
    requireBaseProject(db, request.containerId, projectId);
    const layout = documentLayout(readStoredContent(db, request.containerId));
    if (layout.revision !== request.expectedLayoutRevision)
      throw new LayoutRevisionConflict(request.expectedLayoutRevision, layout.revision);
    if (request.kind === 'undo') {
      const change = readColumnChange(db, request.containerId, request.changeId);
      if (change.local_only || change.is_duplicate) return save();
      return createSemanticFieldPort(db, projectId, change.tag_id).withUndo(
        request.changeId,
        undo => save({ undo })
      );
    }
    const { fields, field, col } = resolveField(db, projectId, layout, request);
    assertRetypable(col, field, request.type);
    // 先于同存储的本表改型核对：给非关系类型带目标同样要拒绝，不能因为走了本表路径就悄悄忽略。
    const targetTagId = relationTargetTag(db, projectId, request.type, request, field);
    const storage = baseColumnTypes[request.type].storage;
    if (storage === field.valueType) return save();
    // 旧文字不会自动匹配成目标表的记录，按改型的一般规则清空，预览里的清空数已经说明。
    return fields.withTypeConfirmation(
      field.id,
      storage,
      request.confirmation,
      confirm => save({ confirm }),
      columnNumberToText(col, field, request.type),
      targetTagId
    );
  }, request.kind === 'confirm');
}

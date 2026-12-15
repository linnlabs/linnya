import { copiedFilterTarget } from './copyFilterTargets';
import { randomUUID } from 'node:crypto';
import {
  createSemanticFieldPort,
  type SemanticFieldDefinition,
} from '@plugin/backend/semanticFields';
import { listSemanticTagNames } from '@plugin/backend/semanticTags';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import type {
  SemanticRecordCondition,
  SemanticRecordPort,
  SemanticRecordObjectRef,
} from '@plugin/backend/semanticRecords';
import type { BaseRelativeDateCondition, BaseView } from '../../../shared/definitions/view';
import { storedLayoutSchema } from '../../../shared/features/baseDocument/layout';
import { saveFieldDisplay } from '../columnManagement/displaySnapshot';
import { readLayout, readStoredContent } from './content';

/** 只替换字段身份；选项 ID、筛选文字、视图 ID 都有自己的生命周期。 */
function copiedFilter(
  filter: BaseView['filter'],
  field: (id: string) => string,
  target: (target: SemanticRecordObjectRef) => SemanticRecordObjectRef
): BaseView['filter'] {
  if ('conditions' in filter)
    return { ...filter, conditions: filter.conditions.map(c => ({ ...c, field: field(c.field) })) };
  function term(c: SemanticRecordCondition): SemanticRecordCondition {
    if (c.kind === 'references')
      return { ...c, fieldId: field(c.fieldId), target: target(c.target) };
    return { ...c, fieldId: field(c.fieldId) };
  }
  const dates = (rules: readonly BaseRelativeDateCondition[] | undefined) =>
    rules && {
      relativeDates: rules.map(rule => ({ ...rule, fieldId: field(rule.fieldId) })),
    };
  return {
    ...filter,
    ...dates(filter.relativeDates),
    terms: filter.terms.map(t =>
      'terms' in t ? { ...t, ...dates(t.relativeDates), terms: t.terms.map(term) } : term(t)
    ),
  };
}

export function copyBaseLayout(
  db: PluginSqliteDatabasePort,
  records: SemanticRecordPort,
  project: string,
  source: string,
  destination: string,
  tableTagId: string,
  copied: Readonly<Record<string, string>>
) {
  const content = readStoredContent(db, source);
  if (content.formatVersion === 1) return { ...content, tableTagId };
  const target = copiedFilterTarget(records, content.views, source, destination);
  const ids = new Map(Object.entries(copied));
  const definitions = new Map<string, { tagId: string; field: SemanticFieldDefinition }>();
  const needed = new Set(content.columns.flatMap(col => ids.get(col.columnId) ?? []));
  function collect(tagId: string) {
    for (const field of createSemanticFieldPort(db, project, tagId).list()) {
      if (needed.delete(field.id)) definitions.set(field.id, { tagId, field });
    }
  }
  collect(tableTagId);
  // 多标签旧表的字段可能只属于副本的附加标签。按新字段身份解析，不能继续管理源标签。
  if (needed.size)
    for (const tag of listSemanticTagNames(db)) {
      if (tag.id !== tableTagId) collect(tag.id);
      if (!needed.size) break;
    }
  if (needed.size) throw new Error('找不到副本字段的所属标签。');
  const titleBinding = content.columns.find(col => col.defaultTitleFieldName);
  const retainsTitle =
    titleBinding &&
    readLayout(db, source).columns.find(col => col.columnId === titleBinding.columnId)?.label ===
      '标题';
  const columns = content.columns.map(col => {
    const fresh = ids.get(col.columnId);
    const local = fresh && definitions.get(fresh);
    if (local) {
      saveFieldDisplay(db, local.field);
      return {
        ...col,
        ...(col.defaultTitleFieldName && {
          defaultTitleFieldName: retainsTitle ? local.field.name : undefined,
        }),
        columnId: local.field.id,
        tagId: local.tagId,
        targetTagId: local.field.targetTagId,
      };
    }
    if (!col.tagId) return col;
    // 已删字段没有副本。给历史失效条件独立身份，防止原表撤回删除时副本也恢复该列。
    const missing = randomUUID();
    ids.set(col.columnId, missing);
    return { ...col, columnId: missing, tagId: tableTagId };
  });
  const field = (id: string) => ids.get(id) ?? id;
  const remap = <T extends { columnId: string }>(ref: T) => ({
    ...ref,
    columnId: field(ref.columnId),
  });
  return storedLayoutSchema.parse({
    ...content,
    tableTagId,
    // 门跟着列换新身份；代表通过的选项 ID 属于字段，副本字段沿用原 ID。门列已删时同样换成那个失效身份。
    ...(content.approvalGate && {
      approvalGate: { ...content.approvalGate, columnId: field(content.approvalGate.columnId) },
    }),
    columns: columns.map(col => {
      if (!col.generation) return col;
      const settings = col.generation.settings;
      const ref = settings.kind === 'image' && settings.referenceColumnId;
      // 关系的目标标签由字段端口持有，源布局未必保存它；副本字段定义已经过宿主重映射。
      const selfRelation =
        ref && columns.some(c => c.columnId === field(ref) && c.targetTagId === tableTagId);
      return {
        ...col,
        generation: {
          ...col.generation,
          settings: {
            ...settings,
            inputColumnIds: settings.inputColumnIds.map(field),
            ...(ref && { referenceColumnId: field(ref) }),
            ...(selfRelation &&
              settings.kind === 'image' &&
              settings.referenceFieldId && { referenceFieldId: field(settings.referenceFieldId) }),
          },
        },
      };
    }),
    views: content.views.map(view => ({
      ...view,
      ...(view.coverColumnId && { coverColumnId: field(view.coverColumnId) }),
      visibleColumns: view.visibleColumns.map(remap),
      ...(view.columnSlots && { columnSlots: view.columnSlots.map(remap) }),
      ...(view.statistics && {
        statistics: Object.fromEntries(
          Object.entries(view.statistics).map(([id, metric]) => [field(id), metric])
        ),
      }),
      filter: copiedFilter(view.filter, field, target),
      order: { ...view.order, sorts: view.order.sorts.map(remap) },
      group: view.group && remap(view.group),
      invalidReferences: view.invalidReferences?.map(remap),
    })),
  });
}

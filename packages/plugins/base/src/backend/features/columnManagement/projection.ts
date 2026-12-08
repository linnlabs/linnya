import { canSort, validGroup, viewFilter } from '../recordQuery/viewConditions';
import { readSemanticTagNames } from '@plugin/backend/semanticTags';
import {
  createSemanticFieldPort,
  type SemanticFieldDefinition,
} from '@plugin/backend/semanticFields';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import type { BaseColumn, BaseLayout } from '../baseDocument/layout';
import type { BaseView } from '../../../shared/definitions/view';
import { BASE_COLUMN_TYPE_IDS } from '../../../shared/definitions/columnTypes';
import { baseColumnTypes } from '../columnTypes';

type FieldDisplay = Pick<
  SemanticFieldDefinition,
  'id' | 'valueType' | 'name' | 'options' | 'targetTagId'
>;
export function presentedType(col: BaseColumn, field: Pick<SemanticFieldDefinition, 'valueType'>) {
  if (field.valueType === 'select')
    return col.selectStyle ?? (col.type === 'status' ? 'status' : 'select');
  const type = BASE_COLUMN_TYPE_IDS.find(id => baseColumnTypes[id].storage === field.valueType);
  if (!type) throw new Error(`未知字段存储：${field.valueType}`);
  return type;
}
/** 布局保留稳定身份和原条件。按当前共享定义投影，使副本和撤回都能看见同一列的现状。 */
export function projectManagedLayout(
  db: PluginSqliteDatabasePort,
  projectId: string,
  layout: BaseLayout
): BaseLayout {
  const tags = readSemanticTagNames(db, [
    ...new Set(layout.columns.flatMap(c => (c.tagId ? [c.tagId] : []))),
  ]);
  const fieldsByTag = new Map<string, Map<string, SemanticFieldDefinition>>();
  return projectFields(layout, (tagId, id) => {
    let fields = fieldsByTag.get(tagId);
    if (!fields) {
      const tag = tags.get(tagId);
      fields = new Map(
        (tag ? createSemanticFieldPort(db, projectId, tag.id).list() : []).map(f => [f.id, f])
      );
      fieldsByTag.set(tagId, fields);
    }
    return fields.get(id);
  });
}
export function projectFields(
  layout: BaseLayout,
  lookup: (tagId: string, id: string) => FieldDisplay | undefined
): BaseLayout {
  const columns = layout.columns.flatMap((col): BaseColumn[] => {
    if (!col.tagId) return [col];
    const field = lookup(col.tagId, col.columnId);
    if (!field) return [];
    const type = presentedType(col, field);
    return [
      {
        ...col,
        type,
        label: col.defaultTitleFieldName === field.name ? '标题' : field.name,
        choiceDisplay: type === 'status' || type === 'select' ? col.choiceDisplay : undefined,
        generation: col.generation?.settings.kind === type ? col.generation : undefined,
        targetTagId: field.targetTagId,
        settings: type === col.type ? col.settings : undefined,
        options: [...field.options],
      },
    ];
  });
  const active = new Map(columns.map(c => [c.columnId, c]));
  const names = new Map(layout.columns.map(c => [c.columnId, c.label]));
  const views = layout.views.map((view): BaseLayout['views'][number] => {
    const invalid: NonNullable<BaseView['invalidReferences']>[number][] = [];
    function keep(
      columnId: string,
      usage: 'filter' | 'sort' | 'group',
      usable = active.has(columnId)
    ) {
      if (!usable && !invalid.some(r => r.columnId === columnId && r.usage === usage))
        invalid.push({ columnId, label: names.get(columnId) ?? '失效字段', usage });
      return usable;
    }
    const filter = viewFilter(active, view.filter, id => {
      keep(id, 'filter', false);
    });
    const [first, ...rest] = view.order.sorts.filter(s => {
      const col = active.get(s.columnId);
      return keep(s.columnId, 'sort', Boolean(col && canSort(col)));
    });
    const group = view.group,
      grouped = group && active.get(group.columnId);
    const groupAvailable =
      group && keep(group.columnId, 'group', Boolean(grouped && validGroup(grouped, group)));
    const visibleColumns = view.visibleColumns.filter(c => active.has(c.columnId));
    return {
      ...view,
      ...(view.frozenColumnCount !== undefined && {
        frozenColumnCount: visibleColumns.length ? Math.min(view.frozenColumnCount, visibleColumns.length) : undefined,
      }),
      ...(view.coverColumnId &&
        active.get(view.coverColumnId)?.type !== 'image' && { coverColumnId: null }),
      ...(view.statistics && {
        statistics: Object.fromEntries(
          Object.entries(view.statistics).filter(
            ([id, metric]) =>
              active.has(id) &&
              (metric === 'filled' || metric === 'unfilled' || active.get(id)?.type === 'number')
          )
        ),
      }),
      visibleColumns,
      filter,
      order: first ? { hasSort: true, sorts: [first, ...rest] } : { hasSort: false, sorts: [] },
      group: groupAvailable ? group : null,
      ...(invalid.length ? { invalidReferences: invalid } : {}),
    };
  });
  return { ...layout, columns, views };
}

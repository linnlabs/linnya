import { TASK_COLUMNS } from '../../../shared/definitions/taskColumns';
import { canSort, validGroup, viewFilter } from '../recordQuery/viewConditions';
import { readSemanticTagNames } from '@plugin/backend/semanticTags';
import {
  createRecordUniquePort,
  createSemanticFieldPort,
  type SemanticFieldDefinition,
} from '@plugin/backend/semanticFields';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import type { BaseColumn, BaseLayout } from '../baseDocument/layout';
import type { BaseView } from '../../../shared/definitions/view';
import { isChoiceDisplayColumnType } from '../../../shared/definitions/columnOperations';
import {
  generationKindFor,
  isGenerationOutputType,
} from '../../../shared/features/generation/outputTypes';
import {
  BASE_COLUMN_STORAGE,
  BASE_COLUMN_TYPE_IDS,
  BASE_SYSTEM_COLUMN_KINDS,
  isNumberStorageColumn,
  isSystemColumn,
  type BaseColumnTypeId,
} from '../../../shared/definitions/columnTypes';

export function withoutTaskSettings({
  taskRole: _role,
  unclaimableOptionIds: _marked,
  acceptance: _acceptance,
  ...column
}: BaseColumn): BaseColumn {
  return column;
}

type FieldDisplay = Pick<
  SemanticFieldDefinition,
  'id' | 'valueType' | 'name' | 'options' | 'targetTagId' | 'generated'
>;
/**
 * 本表最近一次选定的显示类型。`selectStyle` 是只有状态与单选同存储时留下的旧键名，读取时一并认。
 * 它跨存储改型保留：货币改成文字再撤回，仍回到货币而不是普通数字。
 */
export function chosenDisplayType(col: BaseColumn): BaseColumnTypeId {
  return col.displayType ?? col.selectStyle ?? col.type;
}

export function activeGeneration(col: BaseColumn, type: BaseColumnTypeId) {
  // 共享字段在别处跨存储改型后，金额列可能投影为文字列，不能误用原来的生成指令。
  if (type !== chosenDisplayType(col) || !isGenerationOutputType(type)) return;
  return col.generation?.settings.kind === generationKindFor(type) ? col.generation : undefined;
}
/**
 * 按字段当前的存储决定这一列怎么显示。
 * 系统列以 Core 的 `generated` 为准，不看本表记的类型：值只认宿主写入。
 * 本表选定的显示类型与存储相符时沿用它，否则（其他入口改了存储）取该存储的基础类型。
 */
export function presentedType(
  col: BaseColumn,
  field: Pick<SemanticFieldDefinition, 'valueType' | 'generated'>
): BaseColumnTypeId {
  const system = BASE_COLUMN_TYPE_IDS.find(
    id => isSystemColumn(id) && BASE_SYSTEM_COLUMN_KINDS[id] === field.generated
  );
  if (system) return system;
  const chosen = chosenDisplayType(col);
  if (BASE_COLUMN_STORAGE[chosen] === field.valueType && !isSystemColumn(chosen)) return chosen;
  const type = BASE_COLUMN_TYPE_IDS.find(id => BASE_COLUMN_STORAGE[id] === field.valueType);
  if (!type) throw new Error(`未知的字段存储类型“${field.valueType}”。`);
  return type;
}
/** 类型取自当前共享字段。失配时连同原用途专属的选项标记一起移除。 */
export function compatibleTaskColumn(col: BaseColumn, type: BaseColumnTypeId | undefined) {
  return !col.taskRole ||
    TASK_COLUMNS.some(item => item.taskRole === col.taskRole && item.type === type)
    ? col
    : withoutTaskSettings(col);
}

function managedFieldLookup(
  db: PluginSqliteDatabasePort,
  projectId: string,
  columns: BaseColumn[]
) {
  const tags = readSemanticTagNames(db, [
    ...new Set(columns.flatMap(c => (c.tagId ? [c.tagId] : []))),
  ]);
  const fieldsByTag = new Map<string, Map<string, SemanticFieldDefinition>>();
  return (tagId: string, id: string) => {
    let fields = fieldsByTag.get(tagId);
    if (!fields) {
      const tag = tags.get(tagId);
      fields = new Map(
        (tag ? createSemanticFieldPort(db, projectId, tag.id).list() : []).map(f => [f.id, f])
      );
      fieldsByTag.set(tagId, fields);
    }
    return fields.get(id);
  };
}

/** 预览和写事务只校正任务用途。保留原布局中的失效引用、格式和视图，供撤回时恢复。 */
export function reconcileTaskColumns(
  db: PluginSqliteDatabasePort,
  projectId: string,
  layout: BaseLayout
): BaseLayout {
  const tasks = layout.columns.filter(col => col.taskRole && col.tagId);
  if (!tasks.length) return layout;
  const lookup = managedFieldLookup(db, projectId, tasks);
  const columns = layout.columns.map(col => {
    if (!col.taskRole || !col.tagId) return col;
    const field = lookup(col.tagId, col.columnId);
    return compatibleTaskColumn(col, field && presentedType(col, field));
  });
  return { ...layout, columns };
}

/** 布局保留稳定身份和原条件。按当前共享定义投影，使副本和撤回都能看见同一列的现状。 */
export function projectManagedLayout(
  db: PluginSqliteDatabasePort,
  projectId: string,
  containerId: string,
  layout: BaseLayout
): BaseLayout {
  const projected = projectFields(layout, managedFieldLookup(db, projectId, layout.columns));
  const unique = new Set(createRecordUniquePort(db, projectId, containerId).list());
  for (const column of projected.columns) if (unique.has(column.columnId)) column.unique = true;
  return projected;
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
        ...compatibleTaskColumn(col, type),
        type,
        label: col.defaultTitleFieldName === field.name ? '标题' : field.name,
        choiceDisplay: isChoiceDisplayColumnType(type) ? col.choiceDisplay : undefined,
        generation: activeGeneration(col, type),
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
        frozenColumnCount: visibleColumns.length
          ? Math.min(view.frozenColumnCount, visibleColumns.length)
          : undefined,
      }),
      ...(view.coverColumnId &&
        active.get(view.coverColumnId)?.type !== 'image' && { coverColumnId: null }),
      ...(view.statistics && {
        statistics: Object.fromEntries(
          Object.entries(view.statistics).filter(([id, metric]) => {
            const col = active.get(id);
            return (
              col !== undefined &&
              (metric === 'filled' || metric === 'unfilled' || isNumberStorageColumn(col.type))
            );
          })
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

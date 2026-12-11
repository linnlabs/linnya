import { BASE_COLUMN_QUERY_CAPABILITIES } from '../../../shared/definitions/queryCapabilities';
import {
  validateRecordCondition,
  SemanticLayerError,
  type SemanticRecordCondition,
} from '@app/schemas/semantic-field-values';
import { resolveFilter } from '../../../shared/features/rowWindow/filter';
import type { BaseView } from '../../../shared/definitions/view';
import type { BaseColumn, ViewChange } from '../baseDocument/layout';
import { baseColumnTypes } from '../columnTypes';
import { isNumberStorageColumn } from '../../../shared/definitions/columnTypes';

export const canGroup = (col: BaseColumn) => BASE_COLUMN_QUERY_CAPABILITIES[col.type].groupable;
export const canSort = (col: BaseColumn) => BASE_COLUMN_QUERY_CAPABILITIES[col.type].sortable;
export function validGroup(col: BaseColumn, group: NonNullable<BaseView['group']>) {
  return canGroup(col) && (!group.dateUnit || col.type === 'date' || col.type === 'datetime');
}
function usableCondition(column: BaseColumn, term: SemanticRecordCondition) {
  const definition = baseColumnTypes[column.type];
  if (!definition.comparisons.includes(term.kind)) return false;
  // 无选项快照的历史绑定只能由记录端口核对稳定 ID 是否仍在。
  if (
    !column.options &&
    ['select', 'multi_select'].includes(definition.storage) &&
    (term.kind === 'any_of' ||
      term.kind === 'none_of' ||
      (term.kind === 'equals' && typeof term.value === 'string'))
  )
    return true;
  try {
    validateRecordCondition({ valueType: definition.storage, options: column.options ?? [] }, term);
    return true;
  } catch (error) {
    if (error instanceof SemanticLayerError && error.code === 'invalid_query') return false;
    throw error;
  }
}
export function viewFilter(
  columns: ReadonlyMap<string, BaseColumn>,
  filter: BaseView['filter'],
  invalid = (id: string): void => {
    throw new Error(
      `${columns.get(id)?.label ?? '此列'}未绑定或不支持此筛选条件，请核对列类型和比较值。`
    );
  }
) {
  return resolveFilter(
    filter,
    term => {
      const col = columns.get(term.fieldId);
      if (col && usableCondition(col, term)) return true;
      invalid(term.fieldId);
      return false;
    },
    invalid,
    term => {
      const type = columns.get(term.fieldId)?.type;
      if (type === 'date' || type === 'datetime') return true;
      invalid(term.fieldId);
      return false;
    }
  );
}
export function checkSorts(
  fields: ReadonlyMap<string, BaseColumn>,
  sorts: readonly { readonly columnId: string }[]
) {
  if (sorts.length > 3 || new Set(sorts.map(s => s.columnId)).size !== sorts.length)
    throw new Error('排序最多使用三个不同的列。');
  for (const sort of sorts) {
    const col = fields.get(sort.columnId);
    if (!col || !canSort(col)) throw new Error(`${col?.label ?? '此列'}不支持标量排序。`);
  }
}
export function validateViewChange(columns: readonly BaseColumn[], change: ViewChange): ViewChange {
  if (change.kind === 'remove' || change.kind === 'duplicate' || change.kind === 'reorder')
    return change;
  const spec = change.kind === 'add' ? change.view : change.patch;
  const fields = new Map(columns.map(c => [c.columnId, c]));
  for (const [id, metric] of Object.entries(spec.statistics ?? {})) {
    const field = fields.get(id);
    if (!field || (metric !== 'filled' && metric !== 'unfilled' && !isNumberStorageColumn(field.type)))
      throw new Error('统计须选择活动列，求和、平均、最小及最大值仅用于数字列。');
  }
  if (spec.order) checkSorts(fields, spec.order.sorts);
  if (spec.group) {
    const col = fields.get(spec.group.columnId);
    if (!col || !validGroup(col, spec.group))
      throw new Error(
        '此列或日期粒度不支持分组；按日期分组需要日期列，按原值分组请省略 dateUnit。'
      );
  }
  if (!spec.filter) return change;
  const filter = viewFilter(fields, spec.filter);
  return change.kind === 'add'
    ? { ...change, view: { ...change.view, filter } }
    : { ...change, patch: { ...change.patch, filter } };
}

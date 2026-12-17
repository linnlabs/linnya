import type { BaseColumnTypeId } from '@plugin/base/shared';
import type { CustomSelectOption } from '@linnya/renderer-ui';
import { defaultGridMessageTranslate, formatGridMessage, type GridTranslateFn } from '../definitions/gridMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';
import { COLUMN_TYPE_ICONS, TASK_COLUMN_ICONS } from './columnTypeIcons';
import { isColumnGroupable } from '../functions/gridViewQuery';
import { columnKindOf, isTaskColumnType } from '../functions/taskColumns';

// 这些类型的取值本来就会重复，按它们分组才会得到“一组多条”。文字、网址和数字几乎一条一组，
// 仍然可以选，但排在后面，不和常用列混在一起。
const COMMON_GROUP_TYPES: ReadonlySet<BaseColumnTypeId> = new Set([
  'status',
  'select',
  'multi_select',
  'checkbox',
  'date',
  'datetime',
  'relation',
]);

/** 可分组的列：常用类型在前、其余在后，各带类型图标；只有一段时不显示段标题。 */
export function groupFieldOptions(
  columns: readonly BaseGridColumn[],
  translate: GridTranslateFn = defaultGridMessageTranslate
): readonly CustomSelectOption<string>[] {
  const groupable = columns.filter(column => isColumnGroupable(column.type));
  const toOption = (column: BaseGridColumn): CustomSelectOption<string> => {
    const kind = columnKindOf(column);
    return {
      value: column.id,
      text: column.label,
      iconComponent: isTaskColumnType(kind) ? TASK_COLUMN_ICONS[kind] : COLUMN_TYPE_ICONS[kind],
    };
  };
  const common = groupable.filter(column => COMMON_GROUP_TYPES.has(column.type)).map(toOption);
  const others = groupable.filter(column => !COMMON_GROUP_TYPES.has(column.type)).map(toOption);
  if (common.length === 0 || others.length === 0) return [...common, ...others];
  return [
    { isGroup: true, label: formatGridMessage(translate, 'base.grid.group.commonFields') },
    ...common,
    { isGroup: true, label: formatGridMessage(translate, 'base.grid.group.otherFields') },
    ...others,
  ];
}

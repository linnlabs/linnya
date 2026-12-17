import { resolveCardFields } from '../../shared/functions/cardFields';
import { resolveBoardGroupColumn } from '../board';
import { resolveGalleryCoverColumn } from '../gallery';
import type { BaseGridColumn } from '../grid';
import type { BaseView } from '../../../shared/definitions/view';
import { recordTitleColumn } from '../../../shared/features/baseDocument/recordTitle';

/** 卡片控件只回传正文字段。保留原视图里仍选中的列与列宽；标题列原本在就继续保留，原本隐藏也继续隐藏。 */
export function cardFieldLayout(
  view: BaseView,
  fields: readonly string[],
  titleColumnId: string | null
): BaseView['visibleColumns'] {
  const previous = new Map(view.visibleColumns.map(column => [column.columnId, column]));
  const selected = new Set(fields);
  const ordered = view.visibleColumns
    .map(column => column.columnId)
    .filter(columnId => columnId === titleColumnId || selected.has(columnId));
  for (const id of fields) {
    if (id !== titleColumnId && !ordered.includes(id)) ordered.push(id);
  }
  return ordered.map(columnId => previous.get(columnId) ?? { columnId });
}

/** 新视图采用各卡片控件的默认正文列；之后每次打开严格使用用户保存的可见列。 */
export function initialCardFields(columns: readonly BaseGridColumn[], type: BaseView['type']) {
  const title = recordTitleColumn(columns, columns);
  if (!title || type === 'grid') return columns.map(c => ({ columnId: c.id }));
  const excluded =
    type === 'kanban'
      ? resolveBoardGroupColumn(columns, undefined)
      : resolveGalleryCoverColumn(columns, undefined);
  const fields = resolveCardFields(columns, title.id, excluded?.id ?? null);
  return [title, ...fields].map(c => ({ columnId: c.id }));
}

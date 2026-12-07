import { resolveBoardCardColumns, resolveBoardGroupColumn } from '../board';
import { resolveGalleryCardColumns, resolveGalleryCoverColumn } from '../gallery';
import type { BaseGridColumn } from '../grid';
import type { BaseView } from '../../../shared/definitions/view';

/** 卡片控件只回传正文字段。标题始终保留，原有字段宽度仍属于这个视图。 */
export function cardFieldLayout(
  view: BaseView,
  fields: readonly string[],
  title?: string
): BaseView['visibleColumns'] {
  const previous = new Map(view.visibleColumns.map(column => [column.columnId, column]));
  return [...new Set(title ? [title, ...fields] : fields)].map(
    columnId => previous.get(columnId) ?? { columnId }
  );
}

/** 新视图采用各卡片控件的默认正文列；之后每次打开严格使用用户保存的可见列。 */
export function initialCardFields(columns: readonly BaseGridColumn[], type: BaseView['type']) {
  const [title] = columns;
  if (!title || type === 'grid') return columns.map(c => ({ columnId: c.id }));
  const fields =
    type === 'kanban'
      ? resolveBoardCardColumns(columns, resolveBoardGroupColumn(columns, undefined)?.id ?? null)
      : resolveGalleryCardColumns(
          columns,
          resolveGalleryCoverColumn(columns, undefined)?.id ?? null
        );
  return [title, ...fields].map(c => ({ columnId: c.id }));
}

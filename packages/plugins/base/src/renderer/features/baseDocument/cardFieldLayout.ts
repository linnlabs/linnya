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

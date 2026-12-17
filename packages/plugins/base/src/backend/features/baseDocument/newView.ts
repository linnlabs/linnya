import type { z } from 'zod';
import type { BaseLayout, newViewSchema } from '../../../shared/features/baseDocument/layout';
import { recordTitleColumn } from '../../../shared/features/baseDocument/recordTitle';

/** 保存显式字段时连同顺序和列宽一起保留；只有新建并省略字段时才选取卡片正文。 */
export function newView(layout: BaseLayout, view: z.output<typeof newViewSchema>) {
  const { columns } = layout;
  if (view.visibleColumns) return { ...view, visibleColumns: view.visibleColumns };
  let selected = columns;
  if (view.type !== 'grid' && columns.length) {
    const title = recordTitleColumn(columns);
    const special =
      view.type === 'kanban'
        ? (view.group?.columnId ??
          columns.find(c => c.type === 'status')?.columnId ??
          columns.find(c => c.type === 'select')?.columnId)
        : view.coverColumnId === undefined
          ? columns.find(c => c.type === 'image')?.columnId
          : view.coverColumnId;
    selected = [
      ...(title ? [title] : []),
      ...columns
        .filter(c => c.columnId !== title?.columnId && c.columnId !== special)
        .slice(0, 3),
    ];
  }
  return { ...view, visibleColumns: selected.map(c => ({ columnId: c.columnId })) };
}

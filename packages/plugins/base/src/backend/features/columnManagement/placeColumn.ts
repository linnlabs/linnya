import type { BaseColumnPlacement } from '../../../shared/definitions/columnOperations';
import type { BaseLayout } from '../baseDocument/layout';
import { ColumnFailure } from './typePreview';

type ColumnSlot = BaseLayout['views'][number]['visibleColumns'][number];

function insertSlot(slots: ColumnSlot[], slot: ColumnSlot, placement?: BaseColumnPlacement) {
  if (!placement) return [...slots, slot];
  const index = slots.findIndex(item => item.columnId === placement.anchorColumnId);
  if (index < 0) throw new ColumnFailure('invalid_placement', '插入位置须为当前视图中的可见列。');
  const at = index + Number(placement.side === 'right');
  return [...slots.slice(0, at), slot, ...slots.slice(at)];
}

export function placeColumn(
  views: BaseLayout['views'],
  viewId: string | undefined,
  columnId: string,
  placement?: BaseColumnPlacement,
  copyWidthFrom?: string
) {
  if ((viewId || placement) && !views.some(view => view.id === viewId))
    throw new ColumnFailure('view_unavailable', '目标视图已不存在。');
  return views.map(view => {
    const relative = view.id === viewId ? placement : undefined;
    const remembered = new Set(view.columnSlots?.map(item => item.columnId));
    const slots = view.columnSlots
      ? [...view.columnSlots, ...view.visibleColumns.filter(item => !remembered.has(item.columnId))]
      : view.visibleColumns;
    const width = copyWidthFrom && slots.find(slot => slot.columnId === copyWidthFrom)?.width;
    const slot = width ? { columnId, width } : { columnId };
    return {
      ...view,
      visibleColumns: insertSlot(view.visibleColumns, slot, relative),
      ...(view.columnSlots && { columnSlots: insertSlot(slots, slot, relative) }),
    };
  });
}

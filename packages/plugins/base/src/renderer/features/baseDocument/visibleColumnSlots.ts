import type { BaseView } from '../../../shared/definitions/view';
/** 面板把新勾选项放在末尾；表文档按上次隐藏时的槽位和列宽恢复。显式拖序原样提交。 */
export function restoreVisibleSlots(
  view: BaseView | undefined,
  incoming: BaseView['visibleColumns']
): BaseView['visibleColumns'] {
  if (!view?.columnSlots) return incoming;
  const visible = new Set(view.visibleColumns.map(c => c.columnId));
  if (!incoming.some(c => !visible.has(c.columnId))) return incoming;
  const remaining = new Map(incoming.map(c => [c.columnId, c]));
  const ordered = view.columnSlots.flatMap(slot => {
    const col = remaining.get(slot.columnId);
    if (!col) return [];
    remaining.delete(col.columnId);
    return [visible.has(col.columnId) ? col : slot];
  });
  return [...ordered, ...remaining.values()];
}

export type ViewTabDropPlacement = 'before' | 'after';

export interface ViewTabGeometryRect {
  readonly id: string;
  readonly left: number;
  readonly right: number;
}

export interface ViewTabDropTarget {
  readonly targetId: string;
  readonly placement: ViewTabDropPlacement;
}

/**
 * 计算将 draggedId 放到 targetId 之前或之后的新视图 ID 顺序。
 * 若参数无效或结果与原顺序一致，返回 null（不触发无意义的持久化提交）。
 */
export function reorderViewIds(
  ids: readonly string[],
  draggedId: string,
  targetId: string,
  placement: ViewTabDropPlacement
): readonly string[] | null {
  if (ids.length <= 1 || draggedId === targetId) return null;
  if (!ids.includes(draggedId) || !ids.includes(targetId)) return null;

  const remaining = ids.filter(id => id !== draggedId);
  const targetIdx = remaining.indexOf(targetId);
  if (targetIdx < 0) return null;

  const insertIdx = placement === 'before' ? targetIdx : targetIdx + 1;
  const next = [...remaining.slice(0, insertIdx), draggedId, ...remaining.slice(insertIdx)];

  let changed = false;
  for (let i = 0; i < ids.length; i += 1) {
    if (ids[i] !== next[i]) {
      changed = true;
      break;
    }
  }
  return changed ? next : null;
}

/**
 * 根据指针横坐标与当前所有页签的水平位置，解析落点目标及前后方向。
 * 当落点会导致原位不动时返回 null，避免显示误导性的插入指示线。
 */
export function resolveTabDropTarget(
  tabRects: readonly ViewTabGeometryRect[],
  draggedId: string,
  clientX: number
): ViewTabDropTarget | null {
  if (tabRects.length <= 1) return null;
  const orderedIds = tabRects.map(tab => tab.id);
  if (!orderedIds.includes(draggedId)) return null;

  const first = tabRects[0]!;
  const last = tabRects[tabRects.length - 1]!;

  let candidate: ViewTabDropTarget | null = null;
  if (clientX <= first.left) {
    candidate = { targetId: first.id, placement: 'before' };
  } else if (clientX >= last.right) {
    candidate = { targetId: last.id, placement: 'after' };
  } else {
    for (let i = 0; i < tabRects.length; i += 1) {
      const rect = tabRects[i]!;
      if (clientX >= rect.left && clientX <= rect.right) {
        const midpoint = (rect.left + rect.right) / 2;
        candidate = {
          targetId: rect.id,
          placement: clientX < midpoint ? 'before' : 'after',
        };
        break;
      }
      const next = tabRects[i + 1];
      if (next && clientX > rect.right && clientX < next.left) {
        const gapMid = (rect.right + next.left) / 2;
        candidate =
          clientX < gapMid
            ? { targetId: rect.id, placement: 'after' }
            : { targetId: next.id, placement: 'before' };
        break;
      }
    }
  }

  if (!candidate) return null;
  const nextOrder = reorderViewIds(orderedIds, draggedId, candidate.targetId, candidate.placement);
  return nextOrder ? candidate : null;
}

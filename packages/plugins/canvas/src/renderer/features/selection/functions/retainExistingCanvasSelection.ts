import type { CanvasCardId, CanvasElement } from '@plugin/canvas/shared';

/**
 * 选区只能指向当前文档里真实存在的卡片。撤销、Agent 删除或别的视图改动都会让卡片消失，
 * 选区不跟着收缩时，浮条数量、连线、对齐、复制删除等按选区数量分支的操作都会把不存在的卡算进去。
 * 没有变化时返回原数组，调用方据此跳过一次无意义的选区写入。
 */
export function retainExistingCanvasSelection(
  ids: readonly CanvasCardId[],
  elements: readonly CanvasElement[]
): readonly CanvasCardId[] {
  if (!ids.length) return ids;
  const existing = new Set(
    elements.flatMap(element => (element.type === 'edge' ? [] : [element.id]))
  );
  const kept = ids.filter(id => existing.has(id));
  return kept.length === ids.length ? ids : kept;
}

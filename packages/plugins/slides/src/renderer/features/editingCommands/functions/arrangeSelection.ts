import { quantizeManualTranslation, type SlidesManualEditOperation } from '@plugin/slides/shared/authoringEditing';
import { manualSelectionBounds, type ManualEditableTarget } from '../../manualEditing/selection';
import { type ManualEditIntent } from '../../manualEditing/submission';
import type { SelectionArrangement } from '../definitions/selectionArrangement';

/** 多选按选区边界对齐，单选按页边界；等距分布固定选区外沿，以真实可见外框计算间距。 */
export function arrangeSelection(targets: readonly ManualEditableTarget[], action: SelectionArrangement, slideSize: { width: number; height: number }): ManualEditIntent | null {
  if (targets.length === 0 || !targets.every(target => target.capabilities.includes('translate'))) return null;
  const selectedBounds = manualSelectionBounds(targets);
  if (!selectedBounds) return null;
  const bounds = targets.length === 1 ? { x: 0, y: 0, w: slideSize.width, h: slideSize.height } : selectedBounds;
  const deltas = new Map<string, { dx: number; dy: number }>();
  if (action === 'distributeX' || action === 'distributeY') {
    if (targets.length < 3) return null;
    const axis = action === 'distributeX' ? 'x' : 'y';
    const size = action === 'distributeX' ? 'w' : 'h';
    const spans = targets.map(target => ({ target, start: target.bounds[axis], size: target.bounds[size] }));
    for (const { span, start } of distributeSpans(spans, bounds[axis], bounds[size])) {
      deltas.set(span.target.elementId, { dx: axis === 'x' ? start - span.start : 0, dy: axis === 'y' ? start - span.start : 0 });
    }
  } else for (const target of targets) {
    const box = target.bounds;
    deltas.set(target.elementId, {
      dx: action === 'left' ? bounds.x - box.x : action === 'center' ? bounds.x + bounds.w / 2 - box.x - box.w / 2 : action === 'right' ? bounds.x + bounds.w - box.x - box.w : 0,
      dy: action === 'top' ? bounds.y - box.y : action === 'middle' ? bounds.y + bounds.h / 2 - box.y - box.h / 2 : action === 'bottom' ? bounds.y + bounds.h - box.y - box.h : 0,
    });
  }
  const moves = targets.flatMap(target => {
    const raw = deltas.get(target.elementId);
    const delta = raw && quantizeManualTranslation(raw);
    return delta && (delta.dx !== 0 || delta.dy !== 0) ? [{ target, delta }] : [];
  });
  if (moves.length === 0) return null;
  const operations: SlidesManualEditOperation[] = moves.map(({ target, delta }) => ({ op: 'translate_by', targetKind: target.targetKind, target: target.authoringRef, delta }));
  return { operation: operations.length === 1 ? operations[0] : { op: 'batch', operations },
    translationPreviews: moves.map(({ target, delta }) => ({ elementId: target.elementId, affectedElementIds: target.translationElementIds, ...delta })) };
}

interface DistributedSpan { readonly start: number; readonly size: number }

/**
 * 沿一个轴等距分布，返回每个对象的新起点。对象按中心排序（中心相同再按起点），次序只由几何决定。
 * 总尺寸不超过选区跨度时，两端贴住选区外沿、相邻对象间隙相等。
 * 总尺寸超过跨度时对象必然重叠，等间隙会变成负数，把窄对象推出选区甚至页面；
 * 这时改为中心等距：首尾对象不动，其余对象的中心均匀排在两者之间，并限制在原选区内。
 */
function distributeSpans<T extends DistributedSpan>(spans: readonly T[], unionStart: number, unionSize: number): { span: T; start: number }[] {
  const sorted = [...spans].sort((a, b) => (a.start + a.size / 2) - (b.start + b.size / 2) || a.start - b.start);
  const totalSize = sorted.reduce((sum, span) => sum + span.size, 0);
  if (totalSize <= unionSize) {
    const gap = (unionSize - totalSize) / (sorted.length - 1);
    let position = unionStart;
    return sorted.map(span => {
      const start = position;
      position += span.size + gap;
      return { span, start };
    });
  }
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  if (!first || !last) return [];
  const firstCenter = first.start + first.size / 2;
  const step = (last.start + last.size / 2 - firstCenter) / (sorted.length - 1);
  return sorted.map((span, index) => ({
    span,
    start: Math.min(Math.max(firstCenter + step * index - span.size / 2, unionStart), unionStart + unionSize - span.size),
  }));
}

import { findCanvasSectionAt } from '../../../../shared';
import type { CanvasCard, CanvasCardId, CanvasPoint } from '../../../../shared';

export interface CanvasDropTargets {
  readonly sections: readonly CanvasCard[];
  /** 会按落点换区的卡：不是分区本身，也不是跟着被拖分区一起走的成员。 */
  readonly movers: readonly CanvasCard[];
}

/**
 * 每次指针移动要做的落点判断次数上限（会换区的卡 × 分区）。超过时这次拖动不给提示，松手照常按落点归区。
 * 实测 1.2 万张卡整板拖向 120 个分区时一次要 6～16ms，会拖慢拖动本身；1000 张卡时不到 0.5ms。
 */
export const CANVAS_DROP_HINT_BUDGET = 300_000;

/** 手势开始时冻结可见分区与会换区的卡；归属规则与提交时的 assignCanvasSections 同为“中心落点”。 */
export function createCanvasDropTargets(
  cards: readonly CanvasCard[],
  origins: readonly Pick<CanvasCard, 'id' | 'x' | 'y'>[]
): CanvasDropTargets | null {
  const moving = new Set<CanvasCardId>(origins.map(origin => origin.id)),
    byId = new Map(cards.map(card => [card.id, card]));
  const movers = origins.flatMap(origin => {
    const card = byId.get(origin.id);
    if (!card || card.type === 'section' || (card.parentId && moving.has(card.parentId))) return [];
    return [{ ...card, x: origin.x, y: origin.y }];
  });
  const sections = cards.filter(card => card.type === 'section' && !moving.has(card.id));
  if (!movers.length || !sections.length) return null;
  return movers.length * sections.length > CANVAS_DROP_HINT_BUDGET ? null : { sections, movers };
}

/** 松手后会把卡收进去的分区；卡本来就在这个分区里时不提示。 */
export function resolveCanvasDropSections(
  targets: CanvasDropTargets | null,
  delta: CanvasPoint
): readonly CanvasCard[] {
  if (!targets) return [];
  const found = new Map<CanvasCardId, CanvasCard>();
  for (const card of targets.movers) {
    const section = findCanvasSectionAt(targets.sections, {
      x: card.x + delta.x,
      y: card.y + delta.y,
      width: card.width,
      height: card.height,
    });
    if (section && section.id !== card.parentId) found.set(section.id, section);
  }
  return [...found.values()];
}

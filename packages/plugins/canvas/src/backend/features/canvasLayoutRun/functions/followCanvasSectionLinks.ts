import type { CanvasCard, CanvasCardConnection, CanvasCardId } from '../../../../shared';

/**
 * 卡在本区内容区里的位置。cross 垂直于阅读方向，是跨区连线两端要对上的轴；
 * main 沿阅读方向，只在 cross 相同时（网格的同一排）分先后。
 * 用卡的起始边而不是中心：网格同一排的卡起始边完全相同，高矮不一也不会被排出假的先后。
 */
export interface CanvasSectionLinkAnchor {
  readonly cross: number;
  readonly main: number;
}
/** 一个分区里参与“跟随跨区连线”的事实。 */
export interface CanvasSectionLinkOrder {
  /** 位置已由区内规则定下的卡：只给别的区当参照，自己不换位置。 */
  readonly settled: ReadonlyMap<CanvasCardId, CanvasSectionLinkAnchor>;
  /** 按网格排的卡，数组顺序就是网格里的先后。 */
  readonly loose: readonly CanvasCard[];
  /** 给定先后，算出这些网格卡的位置。 */
  readonly place: (
    loose: readonly CanvasCard[]
  ) => ReadonlyMap<CanvasCardId, CanvasSectionLinkAnchor>;
}

const mean = (anchors: readonly CanvasSectionLinkAnchor[]): CanvasSectionLinkAnchor => ({
  cross: anchors.reduce((sum, anchor) => sum + anchor.cross, 0) / anchors.length,
  main: anchors.reduce((sum, anchor) => sum + anchor.main, 0) / anchors.length,
});

/**
 * 让每个区里按网格排的卡，先后贴近它们连到的其他分区的卡，跨区连线因此少交叉。
 *
 * 入参按阅读顺序给出各区。正扫时每个区只看排在它前面的区，回扫时只看后面的区：
 * 单向参照才能让一条链从第一个区一路传下去，两边一起看会被还没排过的那一边带偏。
 * 固定“正、回、正”三遍：第一遍定下主线，回扫让只连向后面的卡也跟上，最后一遍收尾；
 * 遍数固定，结果确定且计算量有界。
 *
 * 只有连到其他分区的卡之间互换位置；没有这种连线的卡留在原来的格子里，
 * 所以没有跨区连线时返回的先后与传入完全相同。
 */
export function followCanvasSectionLinks(
  sections: readonly CanvasSectionLinkOrder[],
  connections: readonly CanvasCardConnection[]
): readonly (readonly CanvasCard[])[] {
  const home = new Map<CanvasCardId, number>(),
    placed = new Map<CanvasCardId, CanvasSectionLinkAnchor>();
  const orders = sections.map(section => [...section.loose]);
  sections.forEach((section, index) => {
    for (const [id, anchor] of [...section.settled, ...section.place(section.loose)]) {
      home.set(id, index);
      placed.set(id, anchor);
    }
  });
  const linked = new Map<CanvasCardId, CanvasCardId[]>();
  const link = (from: CanvasCardId, to: CanvasCardId) => {
    const list = linked.get(from);
    if (list) list.push(to);
    else linked.set(from, [to]);
  };
  for (const { from, to } of connections) {
    const a = home.get(from),
      b = home.get(to);
    // 同区连线归区内算法管；连到分区外的卡没有可比的位置。
    if (a === undefined || b === undefined || a === b) continue;
    link(from, to);
    link(to, from);
  }
  const reorder = (index: number, visible: (other: number) => boolean) => {
    const targets: { readonly card: CanvasCard; readonly at: CanvasSectionLinkAnchor }[] = [];
    for (const card of orders[index]) {
      const anchors = (linked.get(card.id) ?? []).flatMap(id => {
        const other = home.get(id),
          at = placed.get(id);
        return other !== undefined && at !== undefined && visible(other) ? [at] : [];
      });
      if (anchors.length) targets.push({ card, at: mean(anchors) });
    }
    if (targets.length < 2) return;
    const moving = new Set(targets.map(target => target.card.id));
    // sort 稳定：目标位置相同的卡保持原来的先后。
    const sorted = [...targets].sort((a, b) => a.at.cross - b.at.cross || a.at.main - b.at.main);
    let next = 0;
    orders[index] = orders[index].map(card => (moving.has(card.id) ? sorted[next++].card : card));
    for (const [id, anchor] of sections[index].place(orders[index])) placed.set(id, anchor);
  };
  const forward = sections.map((_, index) => index);
  for (const index of forward) reorder(index, other => other < index);
  for (const index of [...forward].reverse()) reorder(index, other => other > index);
  for (const index of forward) reorder(index, other => other < index);
  return orders;
}

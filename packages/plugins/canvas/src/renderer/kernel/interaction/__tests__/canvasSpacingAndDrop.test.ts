import { describe, expect, it } from 'vitest';
import {
  CanvasSectionCardSchema,
  CanvasTextCardSchema,
  type CanvasCard,
  type CanvasCardId,
} from '../../../../shared';
import { createCanvasSnapTargets, snapCanvasMovementWithGuides } from '../functions/canvasSnapping';
import {
  CANVAS_DROP_HINT_BUDGET,
  createCanvasDropTargets,
  resolveCanvasDropSections,
} from '../functions/canvasDropSections';

const base = {
  schemaVersion: 1,
  revision: 0,
  order: 'a0',
  locked: false,
  color: 'white',
  createdBy: { kind: 'user', conversationId: null, runId: null },
  updatedBy: { kind: 'user', conversationId: null, runId: null },
  createdAt: 0,
  updatedAt: 0,
};
let next = 1;
function text(
  x: number,
  y: number,
  parentId: CanvasCardId | null = null,
  width = 100,
  height = 50
) {
  return CanvasTextCardSchema.parse({
    ...base,
    id: `c${next++}`,
    type: 'text',
    x,
    y,
    width,
    height,
    parentId,
    data: { contentVersion: 1, content: { type: 'doc', content: [] } },
  });
}
function section(x: number, y: number, width = 600, height = 400) {
  return CanvasSectionCardSchema.parse({
    ...base,
    id: `c${next++}`,
    type: 'section',
    x,
    y,
    width,
    height,
    parentId: null,
    data: { title: '' },
  });
}
/** 把 moving 从当前位置拖 movement，返回吸附后的位移与参考线。 */
function drag(
  cards: readonly CanvasCard[],
  moving: CanvasCard,
  movement: { x: number; y: number }
) {
  return snapCanvasMovementWithGuides(createCanvasSnapTargets(cards, [moving.id]), movement, 1);
}
const line = (x1: number, y1: number, x2: number, y2: number) => ({
  from: { x: x1, y: y1 },
  to: { x: x2, y: y2 },
});

describe('等距吸附', () => {
  it('接在同一排后面时，间距吸到与前两张相同，并标出两段相等的间距', () => {
    const a = text(0, 0),
      b = text(150, 0),
      moving = text(600, 0);
    // 拖到 x=295：前两张间距 50，所以吸到 300。
    const result = drag([a, b, moving], moving, { x: -305, y: 0 });
    expect(result.delta).toEqual({ x: -300, y: 0 });
    expect(result.guides).toContainEqual(line(100, 25, 150, 25));
    expect(result.guides).toContainEqual(line(250, 25, 300, 25));
  });
  it('夹在两张卡中间时吸到正中，左右两段间距相等', () => {
    const a = text(0, 0),
      b = text(400, 0),
      moving = text(1000, 0);
    const result = drag([a, b, moving], moving, { x: -805, y: 0 });
    expect(result.delta.x).toBe(-800);
    expect(result.guides).toContainEqual(line(100, 25, 200, 25));
    expect(result.guides).toContainEqual(line(300, 25, 400, 25));
  });
  it('边缘对齐比等距更近时用对齐，同一轴不同时画两种提示', () => {
    const a = text(0, 0),
      b = text(150, 0),
      far = text(301, 300),
      moving = text(600, 0);
    // 落在 x=301.5：等距要修正 -1.5，与下方那张左边对齐只要 -0.5。
    const result = drag([a, b, far, moving], moving, { x: -298.5, y: 0 });
    expect(result.delta.x).toBe(-299);
    expect(result.guides.some(guide => guide.from.x === 301 && guide.to.x === 301)).toBe(true);
    expect(result.guides).not.toContainEqual(line(250, 25, 300, 25));
  });
  it('上下不重叠的卡不算同一排，不参与横向等距', () => {
    const a = text(0, 0),
      b = text(150, 100),
      moving = text(600, 0);
    const result = drag([a, b, moving], moving, { x: -305, y: 0 });
    expect(result.delta.x).toBe(-305);
  });
});

describe('拖入分区提示', () => {
  it('卡的中心进入分区（标题条以下）时提示这个分区，松手前移回原处提示消失', () => {
    const target = section(0, 0),
      card = text(800, 100);
    const targets = createCanvasDropTargets([target, card], [{ id: card.id, x: 800, y: 100 }]);
    expect(resolveCanvasDropSections(targets, { x: -600, y: 0 }).map(item => item.id)).toEqual([
      target.id,
    ]);
    // 中心落在标题条上不算进入。
    expect(resolveCanvasDropSections(targets, { x: -600, y: -100 })).toEqual([]);
    expect(resolveCanvasDropSections(targets, { x: 0, y: 0 })).toEqual([]);
  });
  it('已在这个分区里的卡在区内挪动不提示；拖着分区连同成员走也不提示', () => {
    const target = section(0, 0),
      member = text(100, 100, target.id);
    const inside = createCanvasDropTargets([target, member], [{ id: member.id, x: 100, y: 100 }]);
    expect(resolveCanvasDropSections(inside, { x: 50, y: 50 })).toEqual([]);
    const whole = createCanvasDropTargets(
      [target, member],
      [
        { id: target.id, x: 0, y: 0 },
        { id: member.id, x: 100, y: 100 },
      ]
    );
    expect(whole).toBeNull();
  });
  it('每次移动要判断的次数超过预算时整次不提示，不拖慢拖动本身', () => {
    const sections = Array.from({ length: 600 }, (_, index) => section(index * 700, 2000));
    const movers = Array.from({ length: 501 }, (_, index) => text(index * 10, 0));
    expect(movers.length * sections.length).toBeGreaterThan(CANVAS_DROP_HINT_BUDGET);
    const origins = movers.map(card => ({ id: card.id, x: card.x, y: card.y }));
    expect(createCanvasDropTargets([...sections, ...movers], origins)).toBeNull();
    expect(createCanvasDropTargets([...sections, ...movers], origins.slice(0, 500))).not.toBeNull();
  });
});

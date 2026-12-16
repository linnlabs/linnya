import { expect, it, vi } from 'vitest';
import { Container } from 'pixi.js';
import { CanvasCardSchema, type CanvasCard, type CanvasCardId } from '../../../../../shared';
import { CanvasSpatialProjection } from '../../../geometry/CanvasSpatialProjection';
import { CanvasCardPreview } from '../CanvasCardPreview';
import { liftCanvasSceneCards, orderCanvasSceneCards } from '../canvasSectionScene';
import type { CanvasCardPreviewView } from '../definitions/canvasCardView';

const source = { kind: 'agent', conversationId: 'conversation', runId: 'run' };
const card = (id: string, order: string, patch: Partial<CanvasCard> = {}) =>
  CanvasCardSchema.parse({
    id,
    type: 'text',
    schemaVersion: 1,
    revision: 1,
    order,
    locked: false,
    color: 'white',
    createdBy: source,
    updatedBy: source,
    createdAt: 0,
    updatedAt: 0,
    x: 0,
    y: 0,
    width: 200,
    height: 200,
    parentId: null,
    data: { contentVersion: 1, heightMode: 'auto', content: { type: 'doc', content: [] } },
    ...patch,
  });
const viewport = { x: -1000, y: -1000, width: 4000, height: 4000 };
const area = (rects: readonly { width: number; height: number }[] = []) =>
  rects.reduce((sum, rect) => sum + rect.width * rect.height, 0);

/** 与 kernel 同一条路：预览副本 + 提层次序 + 空间投影；场景里只装这些卡。 */
function scene(initial: readonly CanvasCard[]) {
  const views = new Map<CanvasCardId, CanvasCardPreviewView>(
    initial.map(item => [
      item.id,
      {
        card: item,
        container: new Container(),
        body: new Container(),
        paperClip: null,
      },
    ])
  );
  const cards = new Map(initial.map(item => [item.id, item]));
  const originals = new Map<CanvasCardId, CanvasCard>();
  const preview = new CanvasCardPreview({
    views,
    cards,
    originals,
    freeze: vi.fn(),
    move: vi.fn(),
    resize: vi.fn(),
    readMaterial: () => 'paper' as const,
  });
  const base = orderCanvasSceneCards([...initial]);
  const spatial = new CanvasSpatialProjection();
  const ordered = () => liftCanvasSceneCards(base, preview.lifted);
  const reorder = () => spatial.setCards(ordered().flatMap(item => cards.get(item.id) ?? []));
  reorder();
  const drag = (ids: readonly CanvasCardId[], dx: number, dy: number) => {
    preview.place(ids, (display, original) => {
      display.x = original.x + dx;
      display.y = original.y + dy;
    });
    if (preview.lift(ids)) reorder();
    spatial.updateCards([...originals.keys()].flatMap(id => cards.get(id) ?? []));
  };
  const release = () => {
    const lifted = preview.lifted.size > 0;
    spatial.updateCards(preview.restore(new Map(initial.map(item => [item.id, item]))));
    if (lifted) reorder();
  };
  return { cards, preview, spatial, ordered, drag, release };
}

it('拖动中被拖的卡画在最上层并整张可见；松手后回到按 order 的层级，order 数据不变', () => {
  // under 在下、over 在上，二者重叠一半：没拖时 under 被挡住重叠那块。
  const under = card('c1', 'a0'),
    over = card('c2', 'a1', { x: 100 });
  const { cards, preview, spatial, ordered, drag, release } = scene([under, over]);
  expect(area(spatial.project(viewport).get(under.id))).toBeLessThan(200 * 200);

  drag([under.id], 10, 0);
  expect(ordered().map(item => item.id)).toEqual(['c2', 'c1']);
  const lifted = spatial.project(viewport);
  // 拖动中的卡整张露出，原本在上面的卡被它挡住一块；命中也先落到被拖的卡。
  expect(lifted.get(under.id)).toEqual([{ x: 10, y: 0, width: 200, height: 200 }]);
  expect(area(lifted.get(over.id))).toBeLessThan(200 * 200);
  expect(spatial.hitTest({ x: 150, y: 100 })?.id).toBe('c1');
  expect(cards.get(under.id)?.order).toBe('a0');

  release();
  expect(preview.lifted.size).toBe(0);
  expect(ordered().map(item => item.id)).toEqual(['c1', 'c2']);
  expect(spatial.hitTest({ x: 150, y: 100 })?.id).toBe('c2');
  expect(area(spatial.project(viewport).get(under.id))).toBeLessThan(200 * 200);
  expect(cards.get(under.id)).toBe(under);
});

it('多选一起提层并保持彼此原有上下关系；分区仍在卡片之下，锁定的卡不提层', () => {
  const section = card('c10', 'a9', {
    type: 'section',
    width: 600,
    height: 600,
    data: { title: '' },
  });
  const a = card('c11', 'a1'),
    b = card('c12', 'a2'),
    member = card('c13', 'a3', { parentId: section.id }),
    locked = card('c14', 'a0', { locked: true });
  const { ordered, drag, release } = scene([section, a, b, member, locked]);

  // 拖分区时区内可见成员一起预览；被选中的 a 与成员同时提层。
  drag([section.id, member.id, a.id, locked.id], 40, 40);
  expect(ordered().map(item => item.id)).toEqual(['c10', 'c14', 'c12', 'c11', 'c13']);

  release();
  expect(ordered().map(item => item.id)).toEqual(['c10', 'c14', 'c11', 'c12', 'c13']);
});

it('改尺寸不提层：只有拖动才改变绘制次序', () => {
  const under = card('c1', 'a0'),
    over = card('c2', 'a1', { x: 100 });
  const { preview, ordered } = scene([under, over]);
  preview.resize(under.id, { x: 0, y: 0, width: 260, height: 200 });
  expect(preview.lifted.size).toBe(0);
  expect(ordered().map(item => item.id)).toEqual(['c1', 'c2']);
});

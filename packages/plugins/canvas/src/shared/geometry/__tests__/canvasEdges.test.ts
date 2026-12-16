import { expect, it } from 'vitest';
import { CanvasCardSchema, CanvasEdgeSchema, type CanvasCardId } from '../../model/definitions/canvasElement';
import { createCanvasEdgeLayout, layoutCanvasEdges, resolveCanvasEdgeGeometry } from '../functions/canvasEdgeGeometry';
import { flattenCanvasCubic } from '../functions/flattenCanvasCubic';

const source = { kind: 'user', conversationId: null, runId: null };
const base = { schemaVersion: 1, revision: 1, order: 'a0', locked: false, color: 'white', createdBy: source, updatedBy: source, createdAt: 0, updatedAt: 0 };
const card = (id: string, x: number, y: number) => CanvasCardSchema.parse({ ...base, id, type: 'text', x, y, width: 200, height: 100, parentId: null,
  data: { contentVersion: 1, content: { type: 'doc', content: [] } } });
const a = card('c1', 0, 0), b = card('c2', 1000, 0), c = card('c3', 1000, 500);
const cards = new Map([a, b, c].map(item => [item.id, item]));
const edge = (id: string, to = b.id) => CanvasEdgeSchema.parse({ ...base, id, type: 'edge', from: { kind: 'card', cardId: a.id, side: 'auto' },
  to: { kind: 'card', cardId: to, side: 'auto' }, direction: 'forward', lineStyle: 'curve', label: '' });

it('端点停在看得见的纸面边上（几何框内缩 3px），控制柄收敛，直线按中心连线裁切到纸面', () => {
  const curved = resolveCanvasEdgeGeometry(edge('e1'), cards, 4);
  expect(curved.from).toEqual({ x: 197, y: 50 }); expect(curved.to).toEqual({ x: 1003, y: 50 });
  expect(curved.points.length).toBeLessThanOrEqual(129);
  expect(curved.points.every(point => point.x >= 197 && point.x <= 1003 && point.y === 50)).toBe(true);
  const straight = resolveCanvasEdgeGeometry({ ...edge('e2', c.id), lineStyle: 'straight' }, cards);
  expect(straight.from).toEqual({ x: 194, y: 97 }); expect(straight.to).toEqual({ x: 1006, y: 503 });
});
it('同侧端点按另一端顺序排开，悬空端点保留自己的世界坐标', () => {
  const first = edge('e1'), second = edge('e2', c.id);
  const layouts = layoutCanvasEdges([first, second], cards, 1);
  expect(layouts.get(first.id)?.from).toEqual({ x: 197, y: 42 });
  expect(layouts.get(second.id)?.from).toEqual({ x: 197, y: 58 });
  const dangling = resolveCanvasEdgeGeometry({ ...first, to: { kind: 'point', x: 500, y: -100 } }, cards);
  expect(dangling.to).toEqual({ x: 500, y: -100 });
});
it('拖动跨过对角线时保留24世界单位迟滞，不来回换边', () => {
  const target = card('c2', 190, 160), moved = card('c2', 200, 150), connection = edge('e1');
  const before = layoutCanvasEdges([connection], new Map([[a.id, a], [target.id, target]]), 1);
  expect(before.get(connection.id)?.fromSide).toBe('bottom');
  const after = layoutCanvasEdges([connection], new Map([[a.id, a], [moved.id, moved]]), 1, before);
  expect(after.get(connection.id)?.fromSide).toBe('bottom');
});
it('连续局部移动保留未关联曲线，并与全量同侧排开及迟滞结果一致', () => {
  const d = card('c4', 3000, 0), e = card('c5', 4000, 0);
  const isolated = { ...edge('e3'), from: { kind: 'card' as const, cardId: d.id, side: 'auto' as const }, to: { kind: 'card' as const, cardId: e.id, side: 'auto' as const } };
  const edges = [edge('e1'), edge('e2', c.id), isolated], current = new Map([a, b, c, d, e].map(item => [item.id, item]));
  const layout = createCanvasEdgeLayout(edges, current, 4), untouched = layout.read().get(isolated.id);
  for (const [x, y] of [[1200, -300], [-100, 800], [400, 500], [1000, 0]]) {
    const previous = new Map(layout.read()); current.set(b.id, card('c2', x, y));
    const changed = layout.update(current, [b.id], 4), expected = layoutCanvasEdges(edges, current, 4, previous);
    expect(changed).not.toContain(isolated.id); expect(layout.read().get(isolated.id)).toBe(untouched);
    expect(layout.read()).toEqual(expected);
  }
});
it('共线反向控制柄仍保留端点外弯，折线与真实曲线偏差不超过四分之一屏幕像素', () => {
  const points = flattenCanvasCubic([{ x: 0, y: 0 }, { x: -160, y: 0 }, { x: 1160, y: 0 }, { x: 1000, y: 0 }], 4);
  expect(Math.min(...points.map(point => point.x))).toBeLessThan(0);
  expect(Math.max(...points.map(point => point.x))).toBeGreaterThan(1000);
  for (let i = 0; i <= 2000; i++) {
    const t = i / 2000, s = 1 - t, x = 3 * s ** 2 * t * -160 + 3 * s * t ** 2 * 1160 + t ** 3 * 1000;
    const error = Math.min(...points.slice(1).map((point, index) => Math.max(0, Math.min(point.x, points[index].x) - x, x - Math.max(point.x, points[index].x))));
    expect(error * 4).toBeLessThanOrEqual(0.25);
  }
});
it('拖动使用当前倍率细分仍保持相同屏幕误差，低倍率不承担最大倍率的顶点数', () => {
  const curve = [{ x: 0, y: 0 }, { x: -200, y: 700 }, { x: 1200, y: -300 }, { x: 1000, y: 400 }] as const;
  const counts: number[] = [];
  for (const zoom of [0.02, 0.1, 0.6, 1, 4]) {
    const points = flattenCanvasCubic(curve, zoom); counts.push(points.length);
    for (let sample = 0; sample <= 1024; sample++) {
      const t = sample / 1024, s = 1 - t;
      const x = 3 * s * s * t * curve[1].x + 3 * s * t * t * curve[2].x + t ** 3 * curve[3].x;
      const y = 3 * s * s * t * curve[1].y + 3 * s * t * t * curve[2].y + t ** 3 * curve[3].y;
      let error = Infinity;
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1], b = points[i], dx = b.x - a.x, dy = b.y - a.y, length = dx * dx + dy * dy;
        const ratio = length ? Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / length)) : 0;
        error = Math.min(error, Math.hypot(x - a.x - ratio * dx, y - a.y - ratio * dy));
      }
      expect(error * zoom).toBeLessThanOrEqual(0.25);
    }
  }
  expect(counts[2]).toBeLessThan(counts[4]);
});
const straight = (id: string, from: CanvasCardId, to: CanvasCardId) => ({ ...edge(id), lineStyle: 'straight' as const,
  from: { kind: 'card' as const, cardId: from, side: 'auto' as const }, to: { kind: 'card' as const, cardId: to, side: 'auto' as const } });
it('同一对卡之间的正反两条直线分成平行的两道，标签沿线前后错开；直线配曲线时不分道', () => {
  const forward = straight('e1', a.id, b.id), backward = straight('e2', b.id, a.id);
  const layouts = layoutCanvasEdges([forward, backward], cards, 1);
  // 两道相隔 12 世界单位，各自停在纸面边上（纸面内缩 3px：x 197 / 1003）。
  expect(layouts.get(forward.id)?.points).toEqual([{ x: 197, y: 44 }, { x: 1003, y: 44 }]);
  expect(layouts.get(backward.id)?.points).toEqual([{ x: 1003, y: 56 }, { x: 197, y: 56 }]);
  const labels = [layouts.get(forward.id)?.midpoint.x, layouts.get(backward.id)?.midpoint.x];
  expect(labels[0]).toBeCloseTo(519.4); expect(labels[1]).toBeCloseTo(680.6);
  // 只有直线之间才分道：同一对卡上一条直线配一条曲线时，直线仍走中心连线，曲线照常弯出去。
  const single = straight('e4', a.id, c.id), mixed = { ...edge('e5', c.id) };
  expect(layoutCanvasEdges([single, mixed], cards, 1).get(single.id)?.points).toEqual(resolveCanvasEdgeGeometry(single, cards, 1).points);
});
it('斜向分道互相平行、垂直间距固定；纸面窄时收拢间距，最外侧的线仍在纸面内', () => {
  const first = straight('e1', a.id, c.id), second = straight('e2', a.id, c.id);
  const layouts = layoutCanvasEdges([first, second], cards, 1);
  const [p, q] = [layouts.get(first.id)?.points ?? [], layouts.get(second.id)?.points ?? []];
  const direction = (points: readonly { x: number; y: number }[]) => {
    const dx = points[1].x - points[0].x, dy = points[1].y - points[0].y, length = Math.hypot(dx, dy);
    return { x: dx / length, y: dy / length };
  };
  const u = direction(p), v = direction(q);
  expect(u.x * v.y - u.y * v.x).toBeCloseTo(0);
  expect(Math.abs((q[0].x - p[0].x) * -u.y + (q[0].y - p[0].y) * u.x)).toBeCloseTo(12);
  const thin = (id: string, x: number) => CanvasCardSchema.parse({ ...a, id, x, y: 0, height: 40 });
  const left = thin('c11', 0), right = thin('c12', 1000), narrow = new Map([left, right].map(item => [item.id, item]));
  const triple = ['e1', 'e2', 'e3'].map(id => straight(id, left.id, right.id));
  const ys = triple.map(item => layoutCanvasEdges(triple, narrow, 1).get(item.id)?.points[0].y ?? NaN);
  // 纸面半高 17，三道按 0.6 倍收拢到 ±10.2，不再是 ±12。
  expect(ys).toEqual([20 - 10.2, 20, 20 + 10.2].map(y => expect.closeTo(y)));
});
it('拖动卡片时分道不换道，局部更新与全量布局一致', () => {
  const edges = [straight('e1', a.id, b.id), straight('e2', b.id, a.id), edge('e3', c.id)];
  const current = new Map([a, b, c].map(item => [item.id, item]));
  const layout = createCanvasEdgeLayout(edges, current, 1);
  for (const [x, y] of [[300, 600], [-900, 40], [1000, 0]]) {
    const previous = new Map(layout.read()); current.set(b.id, card('c2', x, y));
    layout.update(current, [b.id], 1);
    expect(layout.read()).toEqual(layoutCanvasEdges(edges, current, 1, previous));
    // 正向线始终在自己行进方向的右手侧（屏幕 y 向下时法向的负侧），反向线在另一侧。
    const [forward, backward] = [layout.read().get(edges[0].id), layout.read().get(edges[1].id)];
    if (!forward || !backward) throw new Error('missing lane geometry');
    const dx = forward.to.x - forward.from.x, dy = forward.to.y - forward.from.y;
    expect(Math.sign((backward.from.x - forward.from.x) * dy - (backward.from.y - forward.from.y) * dx)).toBe(-1);
  }
});

import { expect, it } from 'vitest';
import { CanvasTextCardSchema, createCanvasPlainTextDocument } from '@plugin/canvas/shared';
import { canvasConnectionAnchors, canvasEndpointAt } from '../functions/canvasConnectionAnchors';
import { canvasSelectionOutlineCenter } from '../../../kernel/cardFrame';
import { canvasConnectionToolbarPosition } from '../functions/canvasConnectionToolbarPosition';

const card = CanvasTextCardSchema.parse({
  id: 'c1',
  type: 'text',
  schemaVersion: 1,
  revision: 1,
  order: 'a0',
  locked: false,
  color: 'white',
  createdBy: { kind: 'user', conversationId: null, runId: null },
  updatedBy: { kind: 'user', conversationId: null, runId: null },
  createdAt: 0,
  updatedAt: 0,
  x: 100,
  y: 100,
  width: 200,
  height: 100,
  parentId: null,
  data: { contentVersion: 1, content: createCanvasPlainTextDocument('卡片') },
});
it('落在卡身用自动端点，仅16屏幕像素圆点固定边，圆点外半圈也可命中', () => {
  expect(canvasEndpointAt({ x: 150, y: 150 }, [card], 1)).toEqual({
    kind: 'card',
    cardId: card.id,
    side: 'auto',
  });
  expect(canvasEndpointAt({ x: 305, y: 150 }, [card], 1)).toEqual({
    kind: 'card',
    cardId: card.id,
    side: 'right',
  });
  expect(canvasEndpointAt({ x: 310, y: 150 }, [card], 1)).toEqual({
    kind: 'point',
    x: 310,
    y: 150,
  });
  expect(canvasEndpointAt({ x: 310, y: 150 }, [card], 0.5)).toEqual({
    kind: 'card',
    cardId: card.id,
    side: 'right',
  });
});
it('圆点压在选中描边中线上，命中判定与画出的圆点同心', () => {
  const inset = canvasSelectionOutlineCenter('card', 2);
  expect(inset).toBe(2.625);
  expect(canvasConnectionAnchors(card, inset)).toEqual([
    { side: 'top', x: 200, y: 102.625 },
    { side: 'right', x: 297.375, y: 150 },
    { side: 'bottom', x: 200, y: 197.375 },
    { side: 'left', x: 102.625, y: 150 },
  ]);
  expect(canvasSelectionOutlineCenter('paper', 1)).toBe(2.25);
  expect(canvasSelectionOutlineCenter('card', 1)).toBe(2.25);
  // 放大 4 倍时圆点在几何边内 2.8125，若按几何边算会偏出 11.25 屏幕像素，退成自动端点。
  expect(
    canvasEndpointAt({ x: 297, y: 150 }, [card], 4, canvasSelectionOutlineCenter('card', 4))
  ).toEqual({ kind: 'card', cardId: card.id, side: 'right' });
});
it('线浮条避开上方卡片、连线与标签后选择下方位置', () => {
  const point = canvasConnectionToolbarPosition({
    midpoint: { x: 400, y: 300 },
    size: { width: 200, height: 40 },
    viewport: { width: 1000, height: 800 },
    cards: [{ x: 280, y: 150, width: 240, height: 145 }],
    line: [
      { x: 50, y: 300 },
      { x: 750, y: 300 },
    ],
    label: { x: 300, y: 288, width: 200, height: 24 },
  });
  expect(point).toEqual({ x: 300, y: 314 });
});
it('线中点贴着舞台右边时，浮条平移回舞台内的空地，不退到压住起点卡的位置', () => {
  // “跳到起点”后的样子：起点卡在中间，线向右伸出舞台，中点离右边只剩几十像素。
  const start = { x: 226, y: 375, width: 208, height: 113 };
  const point = canvasConnectionToolbarPosition({
    midpoint: { x: 620, y: 431 },
    size: { width: 269, height: 37 },
    viewport: { width: 660, height: 864 },
    cards: [start, { x: 319, y: 570, width: 262, height: 192 }],
    line: [
      { x: 434, y: 431 },
      { x: 806, y: 431 },
    ],
    label: { x: 516, y: 422, width: 64, height: 18 },
  });
  const bar = { ...point, width: 269, height: 37 };
  expect(bar.x + bar.width).toBeLessThanOrEqual(652);
  expect(bar.x < start.x + start.width && bar.y + bar.height > start.y).toBe(false);
});
it('卡片铺满视口、找不到空地时允许遮盖，取压住卡片面积最小的位置', () => {
  const viewport = { width: 600, height: 400 };
  const point = canvasConnectionToolbarPosition({
    midpoint: { x: 300, y: 200 },
    size: { width: 200, height: 40 },
    viewport,
    // 整个视口被卡片铺满，只有下方那张卡顶部留着一条 30px 的缝。
    cards: [
      { x: 0, y: 0, width: 600, height: 185 },
      { x: 0, y: 215, width: 600, height: 185 },
    ],
    line: [
      { x: 0, y: 200 },
      { x: 600, y: 200 },
    ],
    label: null,
  });
  // 上下两侧最近一档各压一张卡 200×25；右侧最近一档骑在缝上，上下各只压 5px，合计最少。
  expect(point).toEqual({ x: 314, y: 180 });
});

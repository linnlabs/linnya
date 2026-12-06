import { expect, it } from 'vitest';
import {
  canvasMinimapFrame,
  canvasMinimapPanTo,
  canvasMinimapRect,
  canvasViewportWorldRect,
} from '../functions/canvasMinimapFrame';

const size = { width: 240, height: 150 },
  viewport = { width: 1200, height: 800 };
const cards = [
  { x: 0, y: 0, width: 400, height: 200 },
  { x: 3600, y: 1800, width: 400, height: 200 },
];

it('内容按比例居中放进小地图，四周留出边距', () => {
  const frame = canvasMinimapFrame(cards, size, 8);
  const first = canvasMinimapRect(frame, cards[0]),
    last = canvasMinimapRect(frame, cards[1]);
  // 内容 4000×2000，按宽度受限：缩放 224/4000，高度 112，上下各留 19。
  expect(first.x).toBeCloseTo(8);
  expect(first.y).toBeCloseTo(19);
  expect(last.x + last.width).toBeCloseTo(232);
  expect(last.y + last.height).toBeCloseTo(131);
});

it('视口框就是屏幕上看得到的那块世界范围；点小地图某处，平移后那里正好在视口中央，倍率不变', () => {
  const frame = canvasMinimapFrame(cards, size, 8),
    camera = { x: 100, y: 50, zoom: 0.5 };
  expect(canvasViewportWorldRect(camera, viewport)).toEqual({
    x: -200,
    y: -100,
    width: 2400,
    height: 1600,
  });
  const target = cards[1],
    center = canvasMinimapRect(frame, {
      x: target.x + target.width / 2,
      y: target.y + target.height / 2,
      width: 0,
      height: 0,
    });
  const { dx, dy } = canvasMinimapPanTo(frame, camera, viewport, center);
  const moved = { ...camera, x: camera.x + dx, y: camera.y + dy },
    seen = canvasViewportWorldRect(moved, viewport);
  expect(seen.x + seen.width / 2).toBeCloseTo(target.x + target.width / 2);
  expect(seen.y + seen.height / 2).toBeCloseTo(target.y + target.height / 2);
  expect(seen.width).toBe(2400);
});

it('空画布或只有一条细线宽的卡时比例仍是有限值', () => {
  expect(Number.isFinite(canvasMinimapFrame([], size, 8).scale)).toBe(true);
  expect(
    Number.isFinite(canvasMinimapFrame([{ x: 10, y: 10, width: 0, height: 300 }], size, 8).scale)
  ).toBe(true);
});

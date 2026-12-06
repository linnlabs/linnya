import { expect, it } from 'vitest';
import { findCanvasOpenPlacement } from '../findCanvasOpenPlacement';

const size = { width: 280, height: 64 },
  center = { x: 500, y: 300 },
  visible = { x: 0, y: 0, width: 1000, height: 600 };
const card = (x: number, y: number, width = 280, height = 64) => ({ x, y, width, height });

it('视口中心空着就放在中心；中心被占时连续插入依次排开，互不压住也不压已有卡', () => {
  expect(findCanvasOpenPlacement({ center, size, obstacles: [], visible })).toEqual({
    x: 360,
    y: 268,
  });

  // 中心有一张别人的卡：新卡不压它，放到最近的空格（先下）。
  const obstacles = [card(380, 260)];
  const first = findCanvasOpenPlacement({ center, size, obstacles, visible });
  expect(first).toEqual({ x: 360, y: 356 });
  // 连点三次：每次把上一张算进障碍，三张都不重叠、与已有卡至少隔 24px。
  const placed = [first];
  for (let index = 0; index < 2; index++)
    placed.push(
      findCanvasOpenPlacement({
        center,
        size,
        obstacles: [...obstacles, ...placed.map(point => card(point.x, point.y))],
        visible,
      })
    );
  const rectangles = [...obstacles, ...placed.map(point => card(point.x, point.y))];
  for (const a of rectangles)
    for (const b of rectangles)
      if (a !== b)
        expect(
          a.x + a.width + 24 <= b.x ||
            b.x + b.width + 24 <= a.x ||
            a.y + a.height + 24 <= b.y ||
            b.y + b.height + 24 <= a.y
        ).toBe(true);
});

it('优先选视口里的空地；视口里放不下才去视口外，附近都满了退回中心', () => {
  // 视口只有一张卡那么大且被占：退到视口外最近的空格，而不是压住。
  const tight = { x: 360, y: 268, width: 280, height: 64 };
  const outside = findCanvasOpenPlacement({
    center,
    size,
    obstacles: [card(360, 268)],
    visible: tight,
  });
  expect(outside).toEqual({ x: 360, y: 356 });
  // 周围 6 圈全被一张巨大的卡挡住：只能退回中心。
  const wall = card(-10000, -10000, 20000, 20000);
  expect(findCanvasOpenPlacement({ center, size, obstacles: [wall], visible })).toEqual({
    x: 360,
    y: 268,
  });
});

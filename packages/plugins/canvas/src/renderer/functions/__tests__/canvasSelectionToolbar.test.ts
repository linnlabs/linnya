import { expect, it } from 'vitest';
import { canvasSelectionToolbarStyle } from '../canvasSelectionToolbarStyle';

it('普通选区上方保留24屏幕px（避让外置连线按钮），贴近胶囊时整体翻到卡下方，不覆盖正文', () => {
  const bounds = { x: 200, y: 160, width: 300, height: 100 };
  expect(canvasSelectionToolbarStyle(bounds, { x: 0, y: 0, zoom: 1 }, 1000).top).toBe('92px');
  expect(
    canvasSelectionToolbarStyle({ ...bounds, y: 50, height: 200 }, { x: 0, y: 0, zoom: 1 }, 1000)
      .top
  ).toBe('274px');
  // 卡顶132时浮条顶64，与胶囊底56恰好间隔8，无须提前翻下。
  expect(
    canvasSelectionToolbarStyle({ ...bounds, y: 132 }, { x: 0, y: 0, zoom: 1 }, 1000).top
  ).toBe('64px');
  expect(
    canvasSelectionToolbarStyle({ ...bounds, y: 131 }, { x: 0, y: 0, zoom: 1 }, 1000).top
  ).toBe('255px');
});
it('缩放和平移后依然按屏幕几何判断冲突，并支持实测工具栏尺寸', () => {
  const bounds = { x: 0, y: 200, width: 400, height: 300 };
  expect(
    canvasSelectionToolbarStyle(bounds, { x: 10, y: -80, zoom: 0.5 }, 320, {
      toolbarHeight: 44,
      capsuleBottom: 60,
    })
  ).toEqual({ left: '160px', top: '194px' });
  expect(canvasSelectionToolbarStyle(null, { x: 0, y: 0, zoom: 1 }, 320)).toEqual({
    display: 'none',
  });
});
it('上方会压住相邻卡片且下方更空时翻到选区下方，两侧都压住时保留压得少的一侧', () => {
  const bounds = { x: 200, y: 400, width: 300, height: 100 },
    camera = { x: 0, y: 0, zoom: 1 };
  const neighbourAbove = { x: 200, y: 200, width: 300, height: 160 };
  expect(
    canvasSelectionToolbarStyle(bounds, camera, 1000, { obstacles: [neighbourAbove] }).top
  ).toBe('524px');
  const neighbourBelow = { x: 200, y: 505, width: 300, height: 300 };
  expect(
    canvasSelectionToolbarStyle(bounds, camera, 1000, {
      obstacles: [neighbourAbove, neighbourBelow],
    }).top
  ).toBe('332px');
  expect(canvasSelectionToolbarStyle(bounds, camera, 1000, { obstacles: [] }).top).toBe('332px');
});
it('选区完全滚出视口时隐藏浮条，不孤立挂在空白边缘', () => {
  expect(
    canvasSelectionToolbarStyle(
      { x: 1200, y: 100, width: 200, height: 100 },
      { x: 0, y: 0, zoom: 1 },
      1000,
      { viewportHeight: 800 }
    )
  ).toEqual({ display: 'none' });
  expect(
    canvasSelectionToolbarStyle(
      { x: 100, y: 900, width: 200, height: 100 },
      { x: 0, y: 0, zoom: 1 },
      1000,
      { viewportHeight: 800 }
    )
  ).toEqual({ display: 'none' });
});

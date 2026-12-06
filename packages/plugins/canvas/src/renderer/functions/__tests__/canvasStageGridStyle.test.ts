import { expect, it } from 'vitest';
import { canvasStageGridStyle } from '../canvasStageGridStyle';

it('点阵跟随相机：点距随缩放，偏移取平移对点距的余数', () => {
  expect(canvasStageGridStyle({ x: 30, y: -10, zoom: 1 }, true)).toEqual({
    '--canvas-grid-step': '24px',
    '--canvas-grid-x': '6px',
    '--canvas-grid-y': '14px',
    '--canvas-grid-alpha': '10%',
  });
});

it('缩小到屏幕点距不足 16px 时点距成倍放大，再远则淡出直到不画', () => {
  expect(canvasStageGridStyle({ x: 0, y: 0, zoom: 0.5 }, true)['--canvas-grid-step']).toBe('24px');
  expect(canvasStageGridStyle({ x: 0, y: 0, zoom: 0.3 }, true)['--canvas-grid-alpha']).toBe('6%');
  expect(canvasStageGridStyle({ x: 0, y: 0, zoom: 0.2 }, true)).toEqual({
    backgroundImage: 'none',
  });
});

it('关掉点阵后任何缩放都不画', () => {
  expect(canvasStageGridStyle({ x: 30, y: -10, zoom: 1 }, false)).toEqual({
    backgroundImage: 'none',
  });
});

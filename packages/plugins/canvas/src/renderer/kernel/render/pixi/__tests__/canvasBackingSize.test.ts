// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { CanvasBackingSize } from '../CanvasBackingSize';

// 缓冲重新分配的真实耗时由 Electron 探针测；这里只验证什么时候分配、分配多大、元素怎么显示。
function setup(width = 660, height = 864) {
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'display:block;width:100%;height:100%';
  const renderer = {
    resolution: 2,
    resize: vi.fn((_width: number, _height: number, resolution: number) => {
      renderer.resolution = resolution;
      // Pixi 的 autoDensity 会把元素尺寸写成缓冲的逻辑尺寸。
      canvas.style.width = `${_width}px`;
      canvas.style.height = `${_height}px`;
    }),
  };
  const backing = new CanvasBackingSize({ renderer, canvas } as never, width, height);
  return { backing, canvas, renderer };
}

it('不带 transient 始终按精确尺寸分配，不留余量', () => {
  const { backing, canvas, renderer } = setup();
  backing.fit(800, 864);
  backing.fit(700, 864);
  expect(renderer.resize.mock.calls).toEqual([
    [800, 864, 2],
    [700, 864, 2],
  ]);
  expect(canvas.style.width).toBe('700px');
  expect(canvas.style.objectFit).toBe('');
});

it('首次回调的尺寸与初始化时相同：不分配，也不改元素样式', () => {
  const { backing, canvas, renderer } = setup();
  backing.fit(660, 864, 2, true);
  expect(renderer.resize).not.toHaveBeenCalled();
  expect(canvas.style.width).toBe('100%');
});

it('变宽的过渡只在第一帧分配一次，停下后的精确调用把缓冲收回', () => {
  const { backing, canvas, renderer } = setup();
  for (const width of [664, 675, 707, 805, 972, 1102, 1140]) backing.fit(width, 864, 2, true);
  expect(renderer.resize.mock.calls).toEqual([[664 + 512, 864, 2]]);
  // 元素盒子始终等于显示尺寸；缓冲更大时贴左上角按原比例显示，多出的部分被裁掉。
  expect(canvas.style.width).toBe('1140px');
  expect(canvas.style.height).toBe('864px');
  expect(canvas.style.objectFit).toBe('cover');
  expect(canvas.style.objectPosition).toBe('left top');

  backing.fit(1140, 864, 2);
  expect(renderer.resize.mock.calls).toEqual([
    [664 + 512, 864, 2],
    [1140, 864, 2],
  ]);
  expect(canvas.style.width).toBe('1140px');
  expect(canvas.style.objectFit).toBe('');
  expect(canvas.style.objectPosition).toBe('');
});

it('变窄的过渡期间不分配，停下后的精确调用把缓冲收回', () => {
  const { backing, canvas, renderer } = setup(1140, 864);
  for (const width of [1136, 1125, 1050, 900, 700, 660]) backing.fit(width, 864, 2, true);
  expect(renderer.resize).not.toHaveBeenCalled();
  expect(canvas.style.width).toBe('660px');
  expect(canvas.style.objectFit).toBe('cover');
  backing.fit(660, 864, 2);
  expect(renderer.resize.mock.calls).toEqual([[660, 864, 2]]);
  expect(canvas.style.objectFit).toBe('');
});

it('缓冲已经精确时，停下后的精确调用什么都不做', () => {
  const { backing, renderer } = setup();
  backing.fit(800, 900, 2, true);
  backing.fit(800, 900, 2);
  expect(renderer.resize.mock.calls).toEqual([[800, 900, 2]]);
});

it('超出余量后再多分配一截', () => {
  const { backing, renderer } = setup();
  backing.fit(700, 864, 2, true);
  backing.fit(1300, 864, 2, true);
  expect(renderer.resize.mock.calls).toEqual([
    [700 + 512, 864, 2],
    [1300 + 512, 864, 2],
  ]);
});

it('余量只留在一个方向：另一个方向变了就重新分配，宽高同时变化按精确尺寸', () => {
  const { backing, canvas, renderer } = setup();
  backing.fit(700, 864, 2, true);
  // 宽度留着余量时高度开始变：宽度必须回到精确，余量改留在高度方向。
  backing.fit(700, 880, 2, true);
  expect(renderer.resize.mock.calls.at(-1)).toEqual([700, 880 + 512, 2]);
  expect(canvas.style.objectFit).toBe('cover');
  backing.fit(720, 900, 2, true);
  expect(renderer.resize.mock.calls.at(-1)).toEqual([720, 900, 2]);
  expect(canvas.style.objectFit).toBe('');
});

it('分辨率变化按精确尺寸分配', () => {
  const { backing, canvas, renderer } = setup();
  backing.fit(700, 864, 2, true);
  backing.fit(710, 864, 1, true);
  expect(renderer.resize.mock.calls.at(-1)).toEqual([710, 864, 1]);
  expect(canvas.style.objectFit).toBe('');
  // 留着余量时只换分辨率、尺寸不变，也要重新分配。
  backing.fit(720, 864, 1, true);
  backing.fit(720, 864, 2, true);
  expect(renderer.resize.mock.calls.at(-1)).toEqual([720, 864, 2]);
});

it('省略分辨率时沿用当前分辨率', () => {
  const { backing, renderer } = setup();
  backing.fit(700, 864, undefined, true);
  expect(renderer.resize.mock.calls).toEqual([[700 + 512, 864, 2]]);
});

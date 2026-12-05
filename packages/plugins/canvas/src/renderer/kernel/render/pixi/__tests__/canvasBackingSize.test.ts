// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { CanvasBackingSize } from '../CanvasBackingSize';

// 缓冲重新分配的真实耗时由 Electron 探针测；这里只验证什么时候分配、分配多大、元素怎么显示。
function setup(width = 660, height = 864, floor = { allocatedWidth: width, floorWidth: () => 0 }) {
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
  const backing = new CanvasBackingSize({ renderer, canvas } as never, width, height, floor);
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

// 交互画布：缓冲宽度不低于窗口宽度。窗口 1400 宽，左侧栏 260，对话栏收起时画布区域 1140 宽。
function windowed(windowWidth: { value: number }, width = 1140, height = 864) {
  return setup(width, height, {
    allocatedWidth: Math.max(width, windowWidth.value),
    floorWidth: () => windowWidth.value,
  });
}

it('初始化就按窗口宽度分配：元素盒子改回显示尺寸，收放侧栏一次也不重新分配', () => {
  const windowWidth = { value: 1400 };
  const { backing, canvas, renderer } = windowed(windowWidth);
  expect(canvas.style.width).toBe('1140px');
  expect(canvas.style.objectFit).toBe('cover');
  for (const width of [1150, 1220, 1330, 1400]) backing.fit(width, 864, 2, true);
  backing.fit(1400, 864, 2);
  expect(canvas.style.objectFit).toBe('');
  for (const width of [1390, 1300, 1180, 1140]) backing.fit(width, 864, 2, true);
  backing.fit(1140, 864, 2);
  expect(renderer.resize).not.toHaveBeenCalled();
  expect(canvas.style.width).toBe('1140px');
  expect(canvas.style.objectFit).toBe('cover');
});

it('窗口变宽：过渡中按新窗口宽度加余量分配一次，停下后收回到新窗口宽度', () => {
  const windowWidth = { value: 1400 };
  const { backing, renderer } = windowed(windowWidth);
  for (const value of [1420, 1480, 1600]) {
    windowWidth.value = value;
    backing.fit(value - 260, 864, 2, true);
  }
  backing.fit(1340, 864, 2);
  expect(renderer.resize.mock.calls).toEqual([
    [1420 + 512, 864, 2],
    [1600, 864, 2],
  ]);
});

it('高度在变：宽度暂时回到显示宽度，余量只留在高度方向；停下后再按窗口宽度分配', () => {
  const windowWidth = { value: 1400 };
  const { backing, canvas, renderer } = windowed(windowWidth);
  backing.fit(1140, 880, 2, true);
  expect(renderer.resize.mock.calls.at(-1)).toEqual([1140, 880 + 512, 2]);
  expect(canvas.style.objectFit).toBe('cover');
  backing.fit(1140, 900, 2, true);
  expect(renderer.resize).toHaveBeenCalledOnce();
  backing.fit(1140, 900, 2);
  expect(renderer.resize.mock.calls.at(-1)).toEqual([1400, 900, 2]);
});

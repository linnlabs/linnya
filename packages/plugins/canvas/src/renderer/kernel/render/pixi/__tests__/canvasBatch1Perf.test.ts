// @vitest-environment jsdom
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { Sprite } from 'pixi.js';
import { CanvasLineLabels } from '../CanvasLineLabels';
import { createCanvasCardMarks } from '../canvasCardMarks';

// Pixi 在模块加载时就用 2D 画布探测混合模式，等到用例内再装桩会先调用 jsdom 的空实现。
const { getContext, fillTexts } = vi.hoisted(() => {
  const fillTexts: string[] = [];
  const measureText = vi.fn<CanvasRenderingContext2D['measureText']>();
  vi.mocked(measureText, { partial: true }).mockImplementation(text => ({ width: text.length * 7 }));
  // 显式选择 DOM 的通用重载，避免 spy 只推断出 Pixi 追加的最后一个 WebGPU 重载。
  const prototype: { getContext(type: string): RenderingContext | null } = HTMLCanvasElement.prototype;
  const getContext = vi.spyOn(prototype, 'getContext');
  vi.mocked(getContext, { partial: true }).mockImplementation(type => {
    if (type !== '2d') return null;
    return {
      // 不模拟像素混合，Pixi 读不到像素时会按不支持该模式处理。
      fillRect: vi.fn(),
      drawImage: vi.fn(),
      getImageData: vi.fn(),
      measureText,
      scale: vi.fn(),
      beginPath: vi.fn(),
      roundRect: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      fillText(text: string) { fillTexts.push(text); },
    };
  });
  return { getContext, fillTexts };
});

beforeAll(() => {
  // 在标签真正开始绘制之前验证导入阶段已命中桩。
  expect(getContext).toHaveBeenCalledWith('2d');
});
afterAll(() => { getContext.mockRestore(); });

it('连线标签胶囊纹理按文案/主题/DPR 缓存：平移与缩放只更新精灵位置与缩放，不重复绘制纹理', () => {
  fillTexts.length = 0;
  const labels = new CanvasLineLabels();
  try {
    labels.sync({
      items: [
        { label: '依赖关系', point: { x: 100, y: 120 } },
        { label: '依赖关系', point: { x: 260, y: 220 } },
      ],
      scale: 1,
      dark: false,
      ink: 0x112233,
      resolution: 2,
    });
    // 同一文案只绘制一次胶囊纹理，两枚精灵共享。
    expect(fillTexts).toEqual(['依赖关系']);
    expect(labels.container.children).toHaveLength(2);

    // 连续平移与缩放：只改位置与 scale，0 次重新绘制标签纹理。
    labels.sync({
      items: [
        { label: '依赖关系', point: { x: 140, y: 150 } },
        { label: '依赖关系', point: { x: 300, y: 250 } },
      ],
      scale: 0.75,
      dark: false,
      ink: 0x112233,
      resolution: 2,
    });
    expect(fillTexts).toEqual(['依赖关系']);
    expect(labels.container.children[0].position.x).toBe(140);
    expect(labels.container.children[0].scale.x).toBe(0.75);

    // 切换暗色主题才按新主题补绘一次。
    labels.sync({
      items: [{ label: '依赖关系', point: { x: 140, y: 150 } }],
      scale: 0.75,
      dark: true,
      ink: 0xecebe8,
      resolution: 2,
    });
    expect(fillTexts).toEqual(['依赖关系', '依赖关系']);
    expect(labels.container.children[1].visible).toBe(false);
  } finally {
    labels.destroy();
  }
});

it('同屏不同文案超过缓存上限：正在显示的贴图一张都不删，移走以后才收回', () => {
  const labels = new CanvasLineLabels();
  const sync = (from: number, count: number, scale = 1, name = (index: number) => `关系${index}`) => labels.sync({
    items: Array.from({ length: count }, (_, index) => ({ label: name(from + index), point: { x: index, y: 0 } })),
    scale, dark: false, ink: 0x112233, resolution: 2,
  });
  const shown = () => labels.container.children.flatMap(child => child instanceof Sprite && child.visible ? [child.texture] : []);
  try {
    sync(0, 300);
    expect(shown()).toHaveLength(300);
    // 已销毁的贴图没有来源，拿去画会抛错，整张画布停在那一帧。
    expect(shown().every(texture => !texture.destroyed && texture.source !== null)).toBe(true);
    const made = shown();
    const canvases = made.map(texture => texture.source.resource);
    // 缩到概览后一条都不画，也收回到上限以内；收回的贴图连同画它用的画布一起放掉像素。
    sync(0, 300, 0);
    expect(shown()).toEqual([]);
    expect(made.filter(texture => texture.destroyed)).toHaveLength(44);
    expect(canvases.filter(canvas => canvas.width === 0 && canvas.height === 0)).toHaveLength(44);
    // 同名的连线再多也只占一张贴图，不能因此把旧文案都留着。
    sync(0, 600, 1, () => '同名');
    expect(new Set(shown()).size).toBe(1);
    expect(made.filter(texture => texture.destroyed)).toHaveLength(45);
  } finally { labels.destroy(); }
});

it('卡片标记共享模块级 TextStyle：销毁单张卡标记不会破坏其他卡的共享样式', () => {
  const first = createCanvasCardMarks();
  const second = createCanvasCardMarks();
  expect(first.stampText.style).toBe(second.stampText.style);
  expect(first.tagText.style).toBe(second.tagText.style);
  first.container.destroy({ children: true, texture: false, context: true });
  expect(second.stampText.style.fontSize).toBe(12);
  expect(second.tagText.style.fontSize).toBe(12);
  second.container.destroy({ children: true, texture: false, context: true });
});

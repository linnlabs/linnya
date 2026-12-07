// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { CanvasLineLabels } from '../CanvasLineLabels';
import { createCanvasCardMarks } from '../canvasCardMarks';

afterEach(() => {
  vi.restoreAllMocks();
});

function stub2dCanvas() {
  const fillTexts: string[] = [];
  const createdCanvases: HTMLCanvasElement[] = [];
  const originalCreateElement = document.createElement.bind(document);
  vi.spyOn(document, 'createElement').mockImplementation(((tagName: string) => {
    const el = originalCreateElement(tagName);
    if (tagName.toLowerCase() === 'canvas') {
      const canvas = el as HTMLCanvasElement;
      createdCanvases.push(canvas);
      const context = {
        font: '',
        textAlign: 'center',
        textBaseline: 'middle',
        fillStyle: '',
        strokeStyle: '',
        lineWidth: 1,
        measureText: (text: string) => ({ width: text.length * 7 }),
        scale: vi.fn(),
        beginPath: vi.fn(),
        roundRect: vi.fn(),
        fill: vi.fn(),
        stroke: vi.fn(),
        fillText: vi.fn((text: string) => {
          fillTexts.push(text);
        }),
      };
      vi.spyOn(canvas, 'getContext').mockReturnValue(context as never);
    }
    return el;
  }) as typeof document.createElement);
  return { fillTexts, createdCanvases };
}

it('连线标签胶囊纹理按文案/主题/DPR 缓存：平移与缩放只更新精灵位置与缩放，不重复绘制纹理', () => {
  const { fillTexts } = stub2dCanvas();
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

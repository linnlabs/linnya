import { parseColor } from '@linnya/color-core';
import type { CanvasChromeColors } from '../kernel';

let probeCanvas: HTMLCanvasElement | null = null;
let resolved: { readonly root: string; readonly colors: CanvasChromeColors } | null = null;

function readProbeContext(): CanvasRenderingContext2D {
  if (!probeCanvas) {
    probeCanvas = document.createElement('canvas');
    probeCanvas.width = 1;
    probeCanvas.height = 1;
  }
  const context = probeCanvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('canvas_2d_unavailable');
  return context;
}

/** 把任意 CSS 颜色（含 color-mix）解析成不透明 RGB 整数。 */
function resolveColor(probe: HTMLElement, token: string): number {
  probe.style.color = `var(${token})`;
  const color = getComputedStyle(probe).color;
  // 不透明 sRGB 已经是最终通道，首开无需为取色初始化 2D 绘图。半透明色仍由浏览器做像素舍入和色域转换。
  const parsed = parseColor(color);
  if (parsed?.alpha === 1) {
    const [red, green, blue] = parsed.channels;
    return (red << 16) | (green << 8) | blue;
  }
  const context = readProbeContext();
  context.clearRect(0, 0, 1, 1);
  context.fillStyle = color;
  context.fillRect(0, 0, 1, 1);
  const [red = 0, green = 0, blue = 0] = context.getImageData(0, 0, 1, 1).data;
  return (red << 16) | (green << 8) | blue;
}

/**
 * 主题 token 只随根元素属性变化（主题、Host 字体抗锯齿等都写在根上），与画布观察外观变化的范围一致
 * （见 installCanvasDisplayProjection）。属性全文作为缓存键，比每次插探针元素强制算样式便宜得多。
 */
function readRootAttributes(): string {
  const root = document.documentElement;
  return root
    .getAttributeNames()
    .map(name => `${name}=${root.getAttribute(name) ?? ''}`)
    .join('\n');
}

/**
 * 画布内的界面色（选中、底色、墨色）跟随 Renderer UI 主题 token，不在 Kernel 里写品牌色。
 * 外观读取经由正文采样、选择与卡片投影频繁调用（复杂画布打开一次约 335 次），根属性不变时直接返回上次结果。
 */
export function readCanvasChrome(): CanvasChromeColors {
  const root = readRootAttributes();
  if (resolved?.root === root) return resolved.colors;
  const probe = document.createElement('span');
  probe.hidden = true;
  document.body.append(probe);
  try {
    const colors = {
      accent: resolveColor(probe, '--color-accent'),
      background: resolveColor(probe, '--color-bg-sidebar'),
      ink: resolveColor(probe, '--color-text-primary'),
      label: resolveColor(probe, '--color-text-secondary'),
    };
    resolved = { root, colors };
    return colors;
  } finally {
    probe.remove();
  }
}

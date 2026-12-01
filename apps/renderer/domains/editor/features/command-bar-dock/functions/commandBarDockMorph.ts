/**
 * 底部格式栏收起成胶囊、胶囊展开回格式栏时的几何与时序规则（纯函数，不碰 DOM）。
 *
 * 变形由一层“表面”完成：它带着与格式栏相同的底色和阴影，从旧元素的位置和尺寸滑到新元素的位置和尺寸，
 * 圆角同时过渡。旧元素的内容快照在表面里先淡出，新元素就位后内容再淡入。
 */

/** 相对承载容器的矩形，单位 CSS 像素。 */
export interface DockRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** 表面需要复刻的外观：底色、阴影和圆角（像素）。 */
export interface DockChrome {
  readonly backgroundColor: string;
  readonly boxShadow: string;
  readonly borderRadius: number;
}

/** 从设计令牌读出的时长（毫秒）与缓动；令牌在“减少动态效果”下会变成 0.01ms。 */
export interface DockMorphTiming {
  readonly travelMs: number;
  readonly travelEasing: string;
  readonly fadeOutMs: number;
  readonly fadeOutEasing: string;
  readonly fadeInMs: number;
  readonly fadeInEasing: string;
}

/** 低于这个时长就当作用户要求减少动态效果，直接切换、不做变形。 */
const REDUCED_MOTION_THRESHOLD_MS = 1;

export function toDockRect(rect: DOMRectReadOnly, container: DOMRectReadOnly): DockRect {
  return {
    x: rect.left - container.left,
    y: rect.top - container.top,
    width: rect.width,
    height: rect.height,
  };
}

/** CSS 时长只出现 `ms` 与 `s` 两种写法；读不出数字说明令牌缺失，按 0 处理（等同不做动画）。 */
export function parseCssDurationMs(value: string): number {
  const text = value.trim();
  const amount = Number.parseFloat(text);
  if (!Number.isFinite(amount)) return 0;
  return text.endsWith('ms') ? amount : text.endsWith('s') ? amount * 1000 : amount;
}

export function shouldRunDockMorph(timing: DockMorphTiming): boolean {
  return timing.travelMs >= REDUCED_MOTION_THRESHOLD_MS;
}

/**
 * 胶囊的圆角用 `--radius-full`（9999px）表示“两端全圆”。直接从 10px 插值到 9999px 时，
 * 一开始就会被浏览器截到高度的一半，宽条立刻变成两端圆的样子；所以按实际能显示的最大圆角插值。
 */
export function visibleRadius(radius: number, rect: DockRect): number {
  return Math.min(radius, Math.min(rect.width, rect.height) / 2);
}

export function buildDockTravelFrames(
  from: { readonly rect: DockRect; readonly chrome: DockChrome },
  to: { readonly rect: DockRect; readonly chrome: DockChrome },
): Keyframe[] {
  const frame = (rect: DockRect, chrome: DockChrome): Keyframe => ({
    transform: `translate(${rect.x}px, ${rect.y}px)`,
    width: `${rect.width}px`,
    height: `${rect.height}px`,
    borderRadius: `${visibleRadius(chrome.borderRadius, rect)}px`,
  });
  return [frame(from.rect, from.chrome), frame(to.rect, to.chrome)];
}

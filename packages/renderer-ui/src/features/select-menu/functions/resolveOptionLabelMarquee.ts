export interface OptionLabelMarqueeMetrics {
  readonly distancePx: number;
  readonly durationMs: number;
}

const SCROLL_SPEED_PX_PER_SECOND = 36;
const MIN_DURATION_MS = 1_800;
const MAX_DURATION_MS = 8_000;

/**
 * 标签文字是否被截断。hover 滚动和“完整文字”原生提示共用这一条判断：
 * 文字完整可见时既不滚动，也不再弹出一遍同样的字。
 */
export function isOptionLabelOverflowing(scrollWidth: number, clientWidth: number): boolean {
  return scrollWidth > clientWidth;
}

/** 只为真实溢出的标签计算滚动距离，滚动速度随文本长度保持稳定。 */
export function resolveOptionLabelMarquee(
  scrollWidth: number,
  clientWidth: number
): OptionLabelMarqueeMetrics | null {
  if (!isOptionLabelOverflowing(scrollWidth, clientWidth)) return null;
  const distancePx = Math.ceil(scrollWidth - clientWidth);

  return {
    distancePx,
    durationMs: Math.min(
      MAX_DURATION_MS,
      Math.max(MIN_DURATION_MS, Math.round((distancePx / SCROLL_SPEED_PX_PER_SECOND) * 1_000))
    ),
  };
}

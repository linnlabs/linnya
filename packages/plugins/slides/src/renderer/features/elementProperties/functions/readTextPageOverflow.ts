import type { ManualEditableTarget } from '../../manualEditing/selection';
import type {
  ElementPropertyMessageKey,
  ElementPropertyMessageResolver,
} from '../definitions/elementPropertyMessageCatalog';

export type PageOverflowSide = 'top' | 'right' | 'bottom' | 'left';

export interface TextPageOverflow {
  readonly side: PageOverflowSide;
  readonly inches: number;
}

export interface SlidePageSize {
  readonly width: number;
  readonly height: number;
}

/** 界面只显示一位小数；不到 0.05 英寸会四舍五入成 0.0，不提示。 */
export const MIN_VISIBLE_PAGE_OVERFLOW_INCHES = 0.05;

const PAGE_OVERFLOW_MESSAGE_KEYS: Readonly<Record<PageOverflowSide, ElementPropertyMessageKey>> = {
  top: 'slides.elementProperties.pageOverflow.top',
  right: 'slides.elementProperties.pageOverflow.right',
  bottom: 'slides.elementProperties.pageOverflow.bottom',
  left: 'slides.elementProperties.pageOverflow.left',
};

/**
 * 只有单选文字框才提示页面溢出；图片、形状、Frame 经常有意出血，不作为异常提醒。
 * 同时超出多边时只返回超出最多的那一边，匹配浮条单行提示的信息密度。
 */
export function readTextPageOverflow(
  target: Pick<ManualEditableTarget, 'targetKind' | 'bounds'>,
  page: SlidePageSize,
): TextPageOverflow | null {
  if (target.targetKind !== 'text') return null;
  if (!Number.isFinite(page.width) || !Number.isFinite(page.height) || page.width <= 0 || page.height <= 0) {
    return null;
  }
  const { x, y, w, h } = target.bounds;
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h)) {
    return null;
  }
  const candidates: readonly TextPageOverflow[] = [
    { side: 'bottom', inches: roundMicroInch(y + h - page.height) },
    { side: 'right', inches: roundMicroInch(x + w - page.width) },
    { side: 'left', inches: roundMicroInch(-x) },
    { side: 'top', inches: roundMicroInch(-y) },
  ];
  let worst: TextPageOverflow | null = null;
  for (const candidate of candidates) {
    if (candidate.inches < MIN_VISIBLE_PAGE_OVERFLOW_INCHES) continue;
    if (!worst || candidate.inches > worst.inches) worst = candidate;
  }
  return worst;
}

/** 用整句插值而不是拼接方向词，保证中英文语序自然。 */
export function formatTextPageOverflowMessage(
  overflow: TextPageOverflow,
  message: ElementPropertyMessageResolver,
): string {
  const rounded = Math.round(overflow.inches * 10) / 10;
  return message(PAGE_OVERFLOW_MESSAGE_KEYS[overflow.side], {
    inches: rounded.toFixed(1),
  });
}

/** 消除二进制浮点加减误差，避免刚好 0.05 英寸被算成 0.04999999999999982 而漏报。 */
function roundMicroInch(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

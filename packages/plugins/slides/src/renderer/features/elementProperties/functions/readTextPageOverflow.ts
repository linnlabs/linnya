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
const MIN_VISIBLE_PAGE_OVERFLOW_INCHES = 0.05;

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
  const { x, y, w, h } = target.bounds;
  const candidates: readonly TextPageOverflow[] = [
    { side: 'bottom', inches: y + h - page.height },
    { side: 'right', inches: x + w - page.width },
    { side: 'left', inches: -x },
    { side: 'top', inches: -y },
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
  return message(PAGE_OVERFLOW_MESSAGE_KEYS[overflow.side], {
    inches: overflow.inches.toFixed(1),
  });
}

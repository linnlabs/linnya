import { canvasFitText } from './canvasFitText';

/** 连线标签在画布上的排版：单行、12px 系统字体，超过最大宽度用省略号截断。 */
export const CANVAS_LINE_LABEL_FONT_SIZE = 12;
export const CANVAS_LINE_LABEL_FONT = `${CANVAS_LINE_LABEL_FONT_SIZE}px system-ui`;
export const CANVAS_LINE_LABEL_MAX_WIDTH = 200;
/** 缩到这个比例以下是概览：卡片只剩标题或缩略图，连线标签不再画。 */
export const CANVAS_LINE_LABEL_MIN_ZOOM = 0.3;

/**
 * 连线标签相对 100% 时的大小。放大时保持屏幕上的固定大小；缩小时与卡片内容同比例缩小——
 * 卡片越缩越小而标签不变，标签就会压住卡片；进入概览后返回 0，表示不画。
 * 截断仍按 100% 的字号与最大宽度计算，缩放只影响画出来的大小。
 */
export function canvasLineLabelScale(zoom: number): number {
  return zoom < CANVAS_LINE_LABEL_MIN_ZOOM ? 0 : Math.min(1, zoom);
}

export function canvasFitLineLabel(label: string, measure: (text: string) => number): string {
  return canvasFitText(label, measure, CANVAS_LINE_LABEL_MAX_WIDTH);
}

/** 画布上看不全（被截断或含换行）的标签才需要悬停看全文。 */
export function canvasLineLabelTruncated(
  label: string,
  measure: (text: string) => number
): boolean {
  return /\n/.test(label) || canvasFitLineLabel(label, measure) !== label;
}

/** 画布上画出来的标签是否还读得清：没画，或字号缩到 9px 以下，都算读不清，悬停时给全文。 */
export function canvasLineLabelLegible(zoom: number): boolean {
  return canvasLineLabelScale(zoom) * CANVAS_LINE_LABEL_FONT_SIZE >= 9;
}

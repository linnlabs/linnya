/**
 * 连线标签胶囊的尺寸口径：单行 12px 系统字体，正文最宽 200，左右各留 8，高 22。
 * 渲染按这组数画；后端放新卡与自动排布按它给标签留位置，两边必须是同一组数。
 */
export const CANVAS_LINE_LABEL_FONT_SIZE = 12;
export const CANVAS_LINE_LABEL_MAX_WIDTH = 200;
export const CANVAS_LINE_LABEL_PADDING_X = 8;
export const CANVAS_LINE_LABEL_HEIGHT = 22;
/** 标签两侧各要露出的一段线：放得下箭头，选中卡片时卡边上的“+”连接点也压不到标签。 */
const LABEL_LINE_CLEARANCE = 28;
/** 中日韩文字、全角符号和表情从这里往后，按一个字号宽估算。 */
const WIDE_CHARACTER_START = 0x2e80;

/** 后端没有字体度量：全角字按一个字号、其余按六成字号估宽，宁宽勿窄，超过最宽按截断后的宽度算。 */
function estimateLabelTextWidth(label: string): number {
  let width = 0;
  for (const char of label)
    width +=
      (char.codePointAt(0) ?? 0) >= WIDE_CHARACTER_START
        ? CANVAS_LINE_LABEL_FONT_SIZE
        : CANVAS_LINE_LABEL_FONT_SIZE * 0.6;
  return Math.min(CANVAS_LINE_LABEL_MAX_WIDTH, width);
}

/** 两张卡之间要放下这条标签时，沿连线方向至少留的空隙；没有标签返回 0。 */
export function canvasLineLabelGap(label: string, axis: 'horizontal' | 'vertical'): number {
  const text = label.trim();
  if (!text) return 0;
  const extent =
    axis === 'horizontal'
      ? estimateLabelTextWidth(text) + CANVAS_LINE_LABEL_PADDING_X * 2
      : CANVAS_LINE_LABEL_HEIGHT;
  return extent + LABEL_LINE_CLEARANCE * 2;
}

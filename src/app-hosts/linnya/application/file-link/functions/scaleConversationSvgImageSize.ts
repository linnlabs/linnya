export interface ConversationSvgImageSize {
  readonly width: number;
  readonly height: number;
}

/** 对话里 SVG 图标常按 24×24 这类小尺寸书写，长边放大到这个值，原尺寸显示看不清。 */
export const CONVERSATION_SVG_MIN_LONG_EDGE = 160;

/**
 * 对话里的 SVG 是矢量，长边小于 160 时按比例放大到 160 再显示，不会糊；
 * 已经达到 160 的照原样返回，避免改变作者给的尺寸和比例。
 */
export function scaleConversationSvgImageSize(input: ConversationSvgImageSize): ConversationSvgImageSize {
  const longEdge = Math.max(input.width, input.height);
  if (longEdge >= CONVERSATION_SVG_MIN_LONG_EDGE) return input;
  const scale = CONVERSATION_SVG_MIN_LONG_EDGE / longEdge;
  return {
    width: Math.max(1, Math.round(input.width * scale)),
    height: Math.max(1, Math.round(input.height * scale)),
  };
}

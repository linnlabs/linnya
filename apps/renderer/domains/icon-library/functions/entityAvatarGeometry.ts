const graphemeSegmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

export interface EntityAvatarGeometry {
  readonly size: number;
  readonly radius: number;
  readonly glyphSize: number;
  readonly textFontSize: number;
}

/** 按用户看到的字数计算，避免把多码位表情或组合字符误判成两个字。 */
export function countAvatarGraphemes(text: string): number {
  return Array.from(graphemeSegmenter.segment(text)).length;
}

/**
 * 头像几何规则：圆角占边长 28%，图形占 66%（边长小于 24 时占 80%），
 * 文字 1 个字占 50%、2 个字占 38%。
 */
export function computeEntityAvatarGeometry(size: number, text = ''): EntityAvatarGeometry {
  const safeSize = Math.max(1, Math.round(size));
  const glyphRatio = safeSize < 24 ? 0.8 : 0.66;
  const textRatio = countAvatarGraphemes(text) > 1 ? 0.38 : 0.5;
  return {
    size: safeSize,
    radius: Math.round(safeSize * 0.28),
    glyphSize: Math.round(safeSize * glyphRatio),
    textFontSize: Math.round(safeSize * textRatio),
  };
}

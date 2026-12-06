/** 阅读字号五档，以正文字号（px）表示；16 与编辑器默认正文相同。 */
export const READING_FONT_SIZES = [14, 16, 17, 18, 20] as const;
export type ReadingFontSize = (typeof READING_FONT_SIZES)[number];

/** 编辑器正文的默认字号：缩放比例 = 所选字号 / 16，标题、段距、正文栏宽按同一比例跟随。 */
export const READING_BASE_FONT_SIZE = 16;

/**
 * 只留 macOS 与 Windows 都自带的两种字体，不随包打字体：
 * sans 沿用界面默认字体（苹方 / 微软雅黑）；song 用宋体（宋体-简 / 宋体）。
 * 楷体在新 Mac 上要从“字体册”下载，不算大多数人都有，所以不提供。
 */
export const READING_FONTS = ['sans', 'song'] as const;
export type ReadingFont = (typeof READING_FONTS)[number];

/**
 * 宋体字体栈：西文排在中文之前，西文和数字用对应的衬线字形，中文落到宋体。
 * Charter / Georgia 两个平台都自带；SimSun / NSimSun 是 Windows 的宋体。
 */
export const READING_SONG_FONT_STACK = "Charter, Georgia, 'Songti SC', STSong, SimSun, NSimSun, serif";

export interface ReadingTypography {
  readonly fontSize: ReadingFontSize;
  readonly font: ReadingFont;
}

export const DEFAULT_READING_TYPOGRAPHY: ReadingTypography = { fontSize: 16, font: 'sans' };

export type ReadingTypographyShortcut = 'increase' | 'decrease' | 'reset';

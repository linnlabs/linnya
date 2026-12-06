import {
  DEFAULT_READING_TYPOGRAPHY,
  READING_BASE_FONT_SIZE,
  READING_FONT_SIZES,
  READING_SONG_FONT_STACK,
  type ReadingFont,
  type ReadingFontSize,
  type ReadingTypography,
  type ReadingTypographyShortcut,
} from '../definitions/readingTypography';

export function readReadingScale(fontSize: ReadingFontSize): number {
  return fontSize / READING_BASE_FONT_SIZE;
}

/** 无衬线不改字体：沿用界面默认字体，返回 null。 */
export function readReadingFontStack(font: ReadingFont): string | null {
  return font === 'song' ? READING_SONG_FONT_STACK : null;
}

/** 调大、调小走到两端就停住，不循环。 */
export function stepReadingFontSize(fontSize: ReadingFontSize, direction: 1 | -1): ReadingFontSize {
  const index = READING_FONT_SIZES.indexOf(fontSize);
  return READING_FONT_SIZES[Math.min(READING_FONT_SIZES.length - 1, Math.max(0, index + direction))];
}

export function isDefaultReadingTypography(typography: ReadingTypography): boolean {
  return typography.fontSize === DEFAULT_READING_TYPOGRAPHY.fontSize && typography.font === DEFAULT_READING_TYPOGRAPHY.font;
}

/** 文档视图根节点上的排版变量；正文 token 在 tokens/typography.css 里按它们重算。 */
export function readEditorReadingStyle(typography: ReadingTypography): Record<string, string> {
  const stack = readReadingFontStack(typography.font);
  return {
    '--editor-reading-scale': String(readReadingScale(typography.fontSize)),
    ...(stack ? { '--editor-reading-font-family': stack } : {}),
  };
}

/**
 * ⌘= / ⌘− / ⌘0（Windows 用 Ctrl）。Shift 加 = 得到的是 +，一并当作调大。
 * Desktop 没有应用菜单，这几个组合不会被应用缩放占用。
 */
export function readReadingTypographyShortcut(
  event: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey'>,
  isMac: boolean,
): ReadingTypographyShortcut | null {
  const primary = isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  if (!primary || event.altKey) return null;
  if (event.key === '=' || event.key === '+') return 'increase';
  if (event.key === '-') return 'decrease';
  if (event.key === '0') return 'reset';
  return null;
}

/** 浮层里的快捷键提示：macOS 写 ⌘ =，其他平台写 Ctrl+=。 */
export function readReadingShortcutLabels(isMac: boolean): Record<ReadingTypographyShortcut, string> {
  const key = (name: string) => (isMac ? `⌘ ${name}` : `Ctrl+${name}`);
  return { increase: key('='), decrease: key('−'), reset: key('0') };
}

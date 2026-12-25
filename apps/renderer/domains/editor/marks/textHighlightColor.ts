/** 高亮颜色由哪个主题变量、按多大比例混出来。 */
export interface TextHighlightColor {
  readonly cssVar: string;
  readonly background: string;
}

/**
 * 把存储里的高亮名（red_text、bright_yellow）换成实际底色。正文、色板和工具条的颜色标识共用这一份，
 * 色板里看到的就是文字上得到的颜色。普通色混 20%；荧光色混 50%，黄色最淡，混到 60% 才像荧光笔。
 */
export function resolveTextHighlightColor(value: string): TextHighlightColor {
  const bright = value.startsWith('bright_');
  const name = bright ? value.slice('bright_'.length) : value.replace(/_text$/, '');
  const cssVar = bright ? `--highlight-bright-${name}` : `--block-text-${name}`;
  const ratio = !bright ? '20%' : name === 'yellow' ? '60%' : '50%';
  return { cssVar, background: `color-mix(in srgb, var(${cssVar}) ${ratio}, transparent)` };
}

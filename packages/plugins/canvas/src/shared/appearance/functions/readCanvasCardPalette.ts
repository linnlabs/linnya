import type { CanvasColor } from '../../model/definitions/canvasElement';
import type { CanvasCardCssPalette, CanvasCardPalette } from '../definitions/canvasCardPalette';

// OKLCH染纸与同色深墨的sRGB投影，DOM与Pixi共同消费，避免两个颜色解析器产生差异。
const light: Readonly<Record<CanvasColor, CanvasCardPalette>> = {
  white: { paper: 0xffffff, title: 0x18181b, body: 0x3b3b40, muted: 0x6f7077 },
  red: { paper: 0xfdf0ed, title: 0x3a1e1a, body: 0x573b36, muted: 0x876762 },
  orange: { paper: 0xfef3e6, title: 0x382412, body: 0x55402e, muted: 0x856d58 },
  yellow: { paper: 0xfcf6dd, title: 0x32290f, body: 0x4f462c, muted: 0x7f7559 },
  green: { paper: 0xedf6ee, title: 0x1a2e20, body: 0x344a3b, muted: 0x607867 },
  cyan: { paper: 0xe9f4fa, title: 0x102a38, body: 0x2c4654, muted: 0x587382 },
  purple: { paper: 0xf4effa, title: 0x2d1f3a, body: 0x4a3b57, muted: 0x796887 },
};
// 深色保持清晰正向抬升：画布底(#1b1b1a) < 分区(#212120) < 白卡(#2a2a28)，彩色卡低饱和温润可读。
const dark: Readonly<Record<CanvasColor, CanvasCardPalette>> = {
  white: { paper: 0x2a2a28, title: 0xf1f1ee, body: 0xc9c9c4, muted: 0x8f8f8a },
  red: { paper: 0x362725, title: 0xfae8e4, body: 0xd8c2bd, muted: 0xa68e88 },
  orange: { paper: 0x352920, title: 0xf8ebdf, body: 0xd5c4b6, muted: 0xa39081 },
  yellow: { paper: 0x332c1e, title: 0xf5edd9, body: 0xd2c7b1, muted: 0x9f947e },
  green: { paper: 0x242f27, title: 0xe6f2e8, body: 0xbfd0c2, muted: 0x8c9e90 },
  cyan: { paper: 0x212e34, title: 0xe0f1f8, body: 0xb7ccd6, muted: 0x849aa4 },
  purple: { paper: 0x302635, title: 0xf3e8f8, body: 0xcec0d6, muted: 0x9b8ca3 },
};
export function readCanvasCardPalette(color: CanvasColor, isDark: boolean): CanvasCardPalette {
  return (isDark ? dark : light)[color];
}
export function readCanvasCardCssPalette(
  color: CanvasColor,
  isDark: boolean
): CanvasCardCssPalette {
  const palette = readCanvasCardPalette(color, isDark),
    css = (value: number) => `#${value.toString(16).padStart(6, '0')}`;
  return {
    paper: css(palette.paper),
    title: css(palette.title),
    body: css(palette.body),
    muted: css(palette.muted),
  };
}

// 分区：浅色介于画布底与白卡之间（克制柔灰），深色略高于画布底、低于卡片底，保持清晰正向层次。
const sectionLight: Readonly<Record<CanvasColor, number>> = {
  white: 0xf1f2f3,
  red: 0xfaf0ee,
  orange: 0xfbf3ea,
  yellow: 0xfaf5e4,
  green: 0xeff6f0,
  cyan: 0xecf4f9,
  purple: 0xf4f0f8,
};
const sectionMoon: Readonly<Record<CanvasColor, number>> = {
  white: 0xe8eff6,
  red: 0xf7eef0,
  orange: 0xf8f1ea,
  yellow: 0xf6f3e4,
  green: 0xe9f3ef,
  cyan: 0xe5f0f8,
  purple: 0xefeef8,
};
const sectionDark: Readonly<Record<CanvasColor, number>> = {
  white: 0x20201f,
  red: 0x2a2120,
  orange: 0x29221c,
  yellow: 0x28241b,
  green: 0x1e2520,
  cyan: 0x1c2429,
  purple: 0x252029,
};
export function readCanvasSectionPalette(
  color: CanvasColor,
  isDark: boolean,
  isMoonBlue = false
): { readonly fill: number; readonly title: number } {
  const palette = readCanvasCardPalette(color, isDark);
  return {
    fill: (isDark ? sectionDark : isMoonBlue ? sectionMoon : sectionLight)[color],
    title: palette.body,
  };
}

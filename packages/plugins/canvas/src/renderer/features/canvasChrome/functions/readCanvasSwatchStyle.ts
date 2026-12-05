import {
  readCanvasCardCssPalette,
  readCanvasLinePalette,
  type CanvasColor,
} from '@plugin/canvas/shared';
import type { CanvasSwatchKind } from '../definitions/canvasSwatch';

const css = (value: number) => `#${value.toString(16).padStart(6, '0')}`;

/**
 * 颜色选择里的小色块。连线色块直接用线色，与画布上的线一致（默认色是灰线，不能画成白圈）。
 * 卡片色块在浅色主题用纸色，描边取同色相深墨，淡染纸也能分辨；暗色主题的纸色都接近黑，
 * 七个色块看起来一样，改用同色相的中间色（与该色连线一致），默认色用中性灰。
 */
export function readCanvasSwatchStyle(
  color: CanvasColor,
  dark: boolean,
  kind: CanvasSwatchKind = 'paper'
): { readonly backgroundColor: string; readonly borderColor: string } {
  const palette = readCanvasCardCssPalette(color, dark);
  if (kind === 'line') {
    // 默认线色不在线色表里，由主题墨色按 34% 混进画布底色（与 CanvasLines 正常缩放下的默认线一致）。
    const line =
      color === 'white'
        ? 'color-mix(in srgb, var(--color-text-primary) 34%, var(--color-bg-sidebar))'
        : css(readCanvasLinePalette(dark)[color]);
    return { backgroundColor: line, borderColor: line };
  }
  if (!dark)
    return {
      backgroundColor: palette.paper,
      borderColor: `color-mix(in srgb, ${palette.title} 38%, transparent)`,
    };
  return {
    backgroundColor: color === 'white' ? palette.muted : css(readCanvasLinePalette(true)[color]),
    borderColor: `color-mix(in srgb, ${palette.title} 20%, transparent)`,
  };
}

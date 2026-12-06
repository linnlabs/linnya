import type { VisualReferenceAntialias } from './definitions';

/**
 * 采集环境的参考图抗锯齿方式。Windows Chromium 给不透明 DOM 文字用 ClearType 彩色次像素（见本目录 README
 * “Windows 字体创建”引用）；macOS 是灰阶。Linux 是否出彩边取决于 fontconfig，用户决定 Linux 仍按灰阶界限验收。
 */
export function readVisualReferenceAntialias(platform: NodeJS.Platform): VisualReferenceAntialias {
  return platform === 'win32' ? 'subpixel' : 'grayscale';
}

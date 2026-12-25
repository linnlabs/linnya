/**
 * @file fontResolution.ts
 * @description 后端插件消费平台字体解析/替换能力的窄门面。
 *
 * 中文说明：
 * - 字体解析是平台排版能力，不属于任何具体插件私有实现；
 * - 后端插件只能通过这个 SDK 消费，避免直接 import host 的
 *   `src/features/font-resolution` 内部路径。
 */

import type * as Contract from '@linnya/plugin-host-contract/backend/fontResolution';
import { resolveFont as resolveHostFont, resolveFontText as resolveHostFontText } from 'src/features/font-resolution';

export type * from '@linnya/plugin-host-contract/backend/fontResolution';
export {
  classifyDominantScript,
  collectRequiredGlyphCodePoints,
  checkFontFamily,
  createSystemFontCatalogQueryRuntime,
  createSystemFontResolutionRuntime,
  FontCatalogUnavailableError,
  listFontFamilies,
} from 'src/features/font-resolution';

// 解析结果只公开插件合同承诺的字面信息，避免调用方依赖目录内部的 cmap 存储。
export const resolveFont: typeof Contract.resolveFont = resolveHostFont;
export const resolveFontText: typeof Contract.resolveFontText = resolveHostFontText;

import {
  collectRequiredGlyphCodePoints,
  resolveFont,
} from '../../../font-resolution/index.js';
import type { FontFileLocator } from '../../definitions/types.js';

/**
 * 默认 Backend runtime 与 standalone system runtime 必须对同一字体目录做出相同选择，
 * 因此系统字体定位规则只由 headless infrastructure 持有一份。
 */
export function createFontFileLocator(): FontFileLocator {
  return {
    locate: (request) => {
      const resolved = resolveFont({
        family: request.family,
        bold: request.bold,
        italic: request.italic,
        script: request.script,
        requiredCodePoints: collectRequiredGlyphCodePoints(request.text),
      });
      if (!resolved.catalogReady || resolved.resolved == null) {
        return undefined;
      }
      return {
        filePath: resolved.resolved.filePath,
        faceIndex: resolved.resolved.faceIndex,
        postscriptName: resolved.resolved.postscriptName,
      };
    },
  };
}

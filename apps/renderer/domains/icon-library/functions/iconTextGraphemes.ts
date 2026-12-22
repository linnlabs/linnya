import { CUSTOM_AGENT_ICON_TEXT_MAX_GRAPHEMES } from '@app/schemas/custom-agents';
import { ICON_LIBRARY_NAME_MAX_LENGTH } from '@app/schemas/icon-library';

const graphemeSegmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const CONTROL_CHAR_PATTERN = /\p{Cc}/gu;

/**
 * 按用户看到的字数（grapheme cluster）截取头像文字，兼容表情、ZWJ 组合与带变体选择符的字符。
 * 去掉首尾空白与控制字符；结果为空串时表示恢复默认图标。
 */
export function truncateEntityIconText(
  value: string,
  maxGraphemes: number = CUSTOM_AGENT_ICON_TEXT_MAX_GRAPHEMES,
): string {
  const cleaned = value.replace(CONTROL_CHAR_PATTERN, '').trim();
  if (!cleaned) return '';
  const segments = Array.from(graphemeSegmenter.segment(cleaned), item => item.segment);
  return segments.slice(0, maxGraphemes).join('');
}

/**
 * 从导入文件名推导图标库名称：去掉最后一个扩展名，清理控制字符与首尾空白，超长按合同上限截断。
 */
export function normalizeIconImportName(filename: string, fallbackName: string): string {
  const baseName = filename.replace(/\.[^./\\]+$/u, '');
  const cleaned = baseName.replace(CONTROL_CHAR_PATTERN, ' ').trim();
  if (!cleaned) return fallbackName;
  if (cleaned.length <= ICON_LIBRARY_NAME_MAX_LENGTH) return cleaned;
  return cleaned.slice(0, ICON_LIBRARY_NAME_MAX_LENGTH).trim() || fallbackName;
}

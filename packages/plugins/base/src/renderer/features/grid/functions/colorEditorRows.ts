import type { JsonValue } from '@app/schemas';
import {
  joinColors,
  parseColorList,
  splitStoredColors,
} from '../../../../shared/features/displayColumns/displayValues';

/** 打开编辑器时一种颜色一行；空格子给一个空行，直接就能输入。 */
export function readColorRowTexts(stored: JsonValue): readonly string[] {
  const colors = typeof stored === 'string' ? splitStoredColors(stored) : [];
  return colors.length > 0 ? colors : [''];
}

/** 各行合成要保存的值，空行忽略；有一行认不出就返回 undefined，不保存半截输入。 */
export function readColorRowsValue(rows: readonly string[]): JsonValue | undefined {
  const colors = parseColorList(rows);
  if (!colors) return undefined;
  return colors.length > 0 ? joinColors(colors) : null;
}

/**
 * 粘贴一串色值时拆成多行。只有一种颜色或认不出时返回 null，按普通文字粘贴。
 * 只在粘贴时拆：手动输入到“#1F6FEB, #F2C”就已经能认出两种颜色，那时拆行会打断后面几位。
 */
export function splitPastedColors(text: string): readonly string[] | null {
  const colors = parseColorList(text);
  return colors && colors.length > 1 ? colors : null;
}

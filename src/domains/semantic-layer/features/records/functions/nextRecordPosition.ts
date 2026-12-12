import { generateKeyBetween } from 'fractional-indexing';

/** 插件也可传二进制排序的自定义键。此时在原串后追加起始键，仍严格排在它之后；达到长度阈值再统一整理。 */
export function nextRecordPosition(tail: string | null): string {
  if (tail === null) return generateKeyBetween(null, null);
  if (/^[A-Za-z][0-9A-Za-z]+$/.test(tail)) {
    try {
      return generateKeyBetween(tail, null);
    } catch (error) {
      if (!(error instanceof Error) || !error.message.startsWith('invalid order key')) throw error;
    }
  }
  return tail + generateKeyBetween(null, null);
}

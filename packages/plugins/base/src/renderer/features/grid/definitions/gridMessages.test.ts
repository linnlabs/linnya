import { describe, expect, it } from 'vitest';
import {
  GRID_MESSAGES_EN,
  GRID_MESSAGES_ZH,
  defaultGridMessageTranslate,
  formatGridMessage,
  isGridMessageKey,
  resolveGridText,
  type GridMessageKey,
} from './gridMessages';

describe('gridMessages', () => {
  it('provides both zh-CN and en-US defaults with matching placeholders for every grid key', () => {
    const zhKeys = Object.keys(GRID_MESSAGES_ZH) as GridMessageKey[];
    const enKeys = Object.keys(GRID_MESSAGES_EN) as GridMessageKey[];
    expect(enKeys).toEqual(zhKeys);

    const extractPlaceholders = (text: string) =>
      Array.from(text.matchAll(/\{(\w+)\}/g), m => m[1]).sort();

    for (const key of zhKeys) {
      expect(GRID_MESSAGES_ZH[key].trim().length).toBeGreaterThan(0);
      expect(GRID_MESSAGES_EN[key].trim().length).toBeGreaterThan(0);
      expect(extractPlaceholders(GRID_MESSAGES_EN[key])).toEqual(
        extractPlaceholders(GRID_MESSAGES_ZH[key])
      );
    }
  });

  it('prefers host translate output and falls back to grid zh defaults for unregistered keys', () => {
    // 宿主已登记英文目录时优先返回英文并完成插值。
    const enTranslate = (key: string) =>
      isGridMessageKey(key) ? GRID_MESSAGES_EN[key] : key;
    expect(
      formatGridMessage(enTranslate, 'base.grid.copy.progress', { loaded: 400, total: 1000 })
    ).toBe('Preparing to copy: 400 / 1000 records');

    // 宿主尚未登记新键（原样返回 key）时自动回退到网格内置中文模板。
    const passthrough = (key: string) => key;
    expect(
      formatGridMessage(passthrough, 'base.grid.copy.progress', { loaded: 400, total: 1000 })
    ).toBe('正在准备复制内容：400 / 1000 条');

    // 后端直接返回的自然语言错误原样保留。
    expect(resolveGridText(defaultGridMessageTranslate, '行版本已变化，请重新读取。')).toBe(
      '行版本已变化，请重新读取。'
    );
  });
});

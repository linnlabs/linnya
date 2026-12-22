import { describe, expect, it } from 'vitest';
import { filterBuiltinIcons, ORDERED_BUILTIN_ICONS } from './iconSearch';
import { normalizeIconImportName, truncateEntityIconText } from './iconTextGraphemes';

describe('iconSearch', () => {
  it('按 AGENT_ICON_GROUPS 顺序平铺全部 107 个图标，支持中英文和编号搜索', () => {
    expect(ORDERED_BUILTIN_ICONS).toHaveLength(107);
    expect(filterBuiltinIcons('')).toHaveLength(107);
    expect(filterBuiltinIcons('钢笔').map(item => item.id)).toContain('pen');
    expect(filterBuiltinIcons('BRIEF').map(item => item.id)).toEqual(['briefcase']);
    expect(filterBuiltinIcons('完全不存在的图标名')).toEqual([]);
  });
});

describe('iconTextGraphemes', () => {
  it('按用户看到的字截取文字头像，正确处理表情、ZWJ 组合与带变体/组合符字符', () => {
    expect(truncateEntityIconText('审稿助手')).toBe('审稿');
    expect(truncateEntityIconText('  EN-Agent  ')).toBe('EN');
    // 单个 ZWJ 表情算 1 个用户可见字，不截断成乱码。
    expect(truncateEntityIconText('👨‍👩‍👧‍👦🚀✨')).toBe('👨‍👩‍👧‍👦🚀');
    // 带肤色修饰符与组合重音符的字符各自算 1 个字。
    expect(truncateEntityIconText('👋🏽e\u0301x')).toBe('👋🏽e\u0301');
    // 清空或仅空白/控制字符返回空串，表示恢复默认首字。
    expect(truncateEntityIconText('  \n\t  ')).toBe('');
  });

  it('导入文件名去掉扩展名并按 40 字符上限截断', () => {
    expect(normalizeIconImportName('红笔稿纸.svg', '图标')).toBe('红笔稿纸');
    expect(normalizeIconImportName('brand.logo.v2.png', '图标')).toBe('brand.logo.v2');
    expect(normalizeIconImportName('.png', '图标')).toBe('图标');
    const longName = `${'长'.repeat(50)}.webp`;
    expect(normalizeIconImportName(longName, '图标')).toHaveLength(40);
  });
});

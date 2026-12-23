import { describe, expect, it } from 'vitest';
import { filterBuiltinIconGroups } from './iconSearch';
import { truncateEntityIconText } from './iconTextGraphemes';

describe('iconSearch', () => {
  it('按组返回内置图标，支持中英文和编号搜索，搜索时只留有结果的组', () => {
    const all = filterBuiltinIconGroups('');
    expect(all.length).toBeGreaterThan(1);
    expect(all.every(group => group.title.length > 0 && group.icons.length > 0)).toBe(true);

    const brief = filterBuiltinIconGroups('BRIEF');
    expect(brief).toHaveLength(1);
    expect(brief.flatMap(group => group.icons.map(item => item.id))).toEqual(['briefcase']);
    expect(filterBuiltinIconGroups('graduation cap').flatMap(group => group.icons.map(item => item.id))).toEqual(['hat-graduation']);
    expect(filterBuiltinIconGroups('厨师').flatMap(group => group.icons.map(item => item.id))).toContain('person-chef');
    expect(filterBuiltinIconGroups('完全不存在的图标名')).toEqual([]);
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
});

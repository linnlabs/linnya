import { describe, expect, it } from 'vitest';
import type { BaseGridColumn } from '../definitions/gridTypes';
import { groupFieldOptions } from './groupFieldOptions';

const column = (id: string, type: BaseGridColumn['type']): BaseGridColumn => ({
  id,
  label: id,
  type,
  width: 120,
});

describe('groupFieldOptions', () => {
  it('取值会重复的列排在前面，一条一组的文字和数字列在后，不能分组的列不出现', () => {
    const options = groupFieldOptions([
      column('标题', 'text'),
      column('状态', 'status'),
      column('预算', 'number'),
      column('封面', 'image'),
      column('截止', 'date'),
    ]);
    expect(options.map(option => option.text ?? `# ${option.label}`)).toEqual([
      '# 常用',
      '状态',
      '截止',
      '# 其他列',
      '标题',
      '预算',
    ]);
  });

  it('只有一类列时不分段', () => {
    expect(groupFieldOptions([column('标题', 'text')]).map(option => option.value)).toEqual(['标题']);
  });
});

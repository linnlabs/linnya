import { describe, expect, it } from 'vitest';
import { groupStatusOptions, statusIconKind } from './statusOptionGroups';

describe('groupStatusOptions', () => {
  it('keeps options without a category out of the todo group so they do not look claimable', () => {
    const groups = groupStatusOptions([
      { id: 'triage', name: '待分诊', category: 'todo' },
      { id: 'paused', name: '暂停' },
      { id: 'ready', name: '可开工', category: 'todo' },
      { id: 'writing', name: '写作中', category: 'doing' },
    ]);
    expect(groups.map(g => [g.category, g.options.map(o => o.id)])).toEqual([
      ['todo', ['triage', 'ready']],
      ['doing', ['writing']],
      ['none', ['paused']],
    ]);
  });

  it('keeps triage options in their own group and icon instead of merging them into todo', () => {
    const groups = groupStatusOptions([
      { id: 'triage', name: '待分诊', category: 'triage' },
      { id: 'ready', name: '可开工', category: 'todo' },
      { id: 'paused', name: '暂停' },
    ]);
    expect(groups.map(g => [g.category, g.options.map(o => o.id)])).toEqual([
      ['triage', ['triage']],
      ['todo', ['ready']],
      ['none', ['paused']],
    ]);
    expect(statusIconKind('triage')).toBe('triage');
    expect(statusIconKind(undefined)).toBe('none');
  });
});

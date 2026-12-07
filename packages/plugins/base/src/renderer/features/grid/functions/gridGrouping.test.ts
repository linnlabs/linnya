import { describe, expect, it } from 'vitest';
import type { BaseGridColumn } from '../definitions/gridTypes';
import {
  buildGroupSections,
  formatGroupHeaderPresentation,
  intersectExpandedGroupRanges,
  resolveGroupedFlatRow,
  serializeGroupKey,
} from './gridGrouping';

describe('gridGrouping', () => {
  it('builds flat prefix offsets with local collapse state and resolves rows in O(log G)', () => {
    const buckets = [
      { key: 'st_todo', count: 20_000 },
      { key: 'st_doing', count: 30_000 },
      { key: null, count: 5 },
    ];
    const expanded = buildGroupSections(buckets, new Set());
    expect(expanded.totalFlatRows).toBe(1 + 20_000 + 1 + 30_000 + 1 + 5);
    expect(resolveGroupedFlatRow(expanded.sections, 0)).toMatchObject({
      kind: 'group-header',
      section: { key: 'st_todo' },
    });
    expect(resolveGroupedFlatRow(expanded.sections, 20_000)).toMatchObject({
      kind: 'data',
      section: { key: 'st_todo' },
      rowIndexInGroup: 19_999,
    });
    expect(resolveGroupedFlatRow(expanded.sections, 20_001)).toMatchObject({
      kind: 'group-header',
      section: { key: 'st_doing' },
    });
    expect(resolveGroupedFlatRow(expanded.sections, 50_002)).toMatchObject({
      kind: 'group-header',
      section: { key: null },
    });

    // 本地折叠 st_todo 后，只留组头 1 行，后续组自然前移，不影响原 count。
    const collapsed = buildGroupSections(buckets, new Set([serializeGroupKey('st_todo')]));
    expect(collapsed.totalFlatRows).toBe(1 + 1 + 30_000 + 1 + 5);
    expect(collapsed.sections[0].count).toBe(20_000);
    expect(collapsed.sections[0].visibleDataCount).toBe(0);
    expect(resolveGroupedFlatRow(collapsed.sections, 1)).toMatchObject({
      kind: 'group-header',
      section: { key: 'st_doing' },
    });

    const overlaps = intersectExpandedGroupRanges(collapsed.sections, 0, 15);
    expect(overlaps).toHaveLength(1);
    expect(overlaps[0]).toMatchObject({
      section: { key: 'st_doing' },
      firstInGroup: 0,
      lastInGroup: 13,
    });
  });

  it('formats status, option, checkbox, and empty group headers cleanly', () => {
    const statusCol: BaseGridColumn = {
      id: 'c2',
      label: '状态',
      type: 'status',
      width: 120,
      options: [{ id: 'st_doing', name: '进行中', category: 'doing', color: 'blue' }],
    };
    expect(formatGroupHeaderPresentation('st_doing', statusCol)).toMatchObject({
      label: '进行中',
      isEmpty: false,
      statusCategory: 'doing',
    });
    expect(formatGroupHeaderPresentation(null, statusCol)).toEqual({
      label: '空值',
      isEmpty: true,
    });
    expect(
      formatGroupHeaderPresentation(true, { id: 'c5', label: '已审核', type: 'checkbox', width: 80 })
    ).toEqual({
      label: '是',
      isEmpty: false,
    });
  });
});

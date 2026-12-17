import { describe, expect, it } from 'vitest';
import { titleField } from '../../../backend/features/rowWindow/relationTitles';
import { layoutSchema } from './layout';
import { recordTextColumn, recordTitleColumn } from './recordTitle';

function layoutOf(columns: readonly unknown[]) {
  return layoutSchema.parse({
    formatVersion: 2,
    revision: 1,
    columns,
    views: [
      {
        id: 'v',
        name: '表格',
        type: 'grid',
        visibleColumns: columns.map(column => ({
          columnId: (column as { columnId: string }).columnId,
        })),
        filter: { kind: 'all', terms: [] },
        order: { hasSort: false, sorts: [] },
        group: null,
        rowHeight: 36,
      },
    ],
  });
}

describe('recordTitleColumn', () => {
  it('picks the first text column in table layout order, not the view order', () => {
    const layout = layoutOf([
      { columnId: 'stage', type: 'select', options: [{ id: 'p1', name: 'P1' }] },
      { columnId: 'title', type: 'text', label: '标题' },
      { columnId: 'notes', type: 'text', label: '备注' },
    ]);
    const viewColumns = [layout.columns[0], layout.columns[2], layout.columns[1]];
    expect(recordTextColumn(layout.columns)?.columnId).toBe('title');
    expect(recordTitleColumn(layout.columns, viewColumns)?.columnId).toBe('title');
    expect(titleField(layout.columns)).toBe('title');
  });

  it('falls back to the first view column for display only when the table has no text column', () => {
    const layout = layoutOf([
      { columnId: 'stage', type: 'select', options: [{ id: 'p1', name: 'P1' }] },
      { columnId: 'price', type: 'number' },
    ]);
    const viewColumns = [layout.columns[1], layout.columns[0]];
    expect(recordTextColumn(layout.columns)).toBeUndefined();
    expect(titleField(layout.columns)).toBeUndefined();
    expect(recordTitleColumn(layout.columns, viewColumns)?.columnId).toBe('price');
  });
});

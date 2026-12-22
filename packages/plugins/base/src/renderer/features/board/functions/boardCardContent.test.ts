import { describe, expect, it } from 'vitest';
import { DEFAULT_GRID_CELL_EDITOR_REGISTRY, type BaseGridColumn } from '../../grid';
import { layoutBoardCardFields } from './boardCardContent';

const column = (id: string, type: BaseGridColumn['type']): BaseGridColumn => ({
  id,
  label: id,
  type,
  width: 120,
});

describe('layoutBoardCardFields', () => {
  it('merges tag-like fields into one row and keeps names only where the value alone is ambiguous', () => {
    const layout = layoutBoardCardFields(
      [
        column('priority', 'select'),
        column('code', 'text'),
        column('due', 'date'),
        column('topics', 'multi_select'),
        column('amount', 'number'),
        column('done', 'checkbox'),
        column('link', 'url'),
        column('owner', 'assignee'),
        column('editor', 'modified_by'),
      ],
      DEFAULT_GRID_CELL_EDITOR_REGISTRY
    );
    expect(layout.tags.map(c => c.id)).toEqual(['priority', 'topics', 'owner']);
    expect(layout.lines.map(l => [l.column.id, l.showLabel])).toEqual([
      ['code', false],
      ['due', true],
      ['amount', true],
      ['done', true],
      ['link', false],
      // 修改人带字段名，和负责人分得开。
      ['editor', true],
    ]);
  });
});

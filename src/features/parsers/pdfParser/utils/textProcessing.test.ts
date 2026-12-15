import { describe, expect, it } from 'vitest';
import { processTableRow } from './textProcessing';

describe('processTableRow', () => {
  it('preserves escaped pipes and trailing escaped pipes in Markdown table rows', () => {
    expect(processTableRow('| a\\|b | `c\\|d` |')).toEqual({
      cells: ['a|b', '`c|d`'],
      rowText: 'a|b | `c|d`',
    });
    expect(processTableRow('| left | right\\|')).toEqual({
      cells: ['left', 'right|'],
      rowText: 'left | right|',
    });
    expect(processTableRow('|  | value |')).toEqual({
      cells: ['', 'value'],
      rowText: ' | value',
    });
  });
});

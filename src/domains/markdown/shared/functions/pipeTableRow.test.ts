import { describe, expect, it } from 'vitest';
import { escapePipeTableCell, hasUnescapedPipe, splitPipeTableRow } from './pipeTableRow';

describe('pipeTableRow', () => {
  it('unescapes \\| inside plain text and inline code without splitting columns', () => {
    expect(splitPipeTableRow('| a\\|b | `c\\|d` |')).toEqual(['a|b', '`c|d`']);
    expect(splitPipeTableRow('| \\| | `\\|\\|` |')).toEqual(['|', '`||`']);
  });

  it('does not drop a trailing escaped pipe as an outer closing pipe', () => {
    expect(splitPipeTableRow('| a | b\\|')).toEqual(['a', 'b|']);
    expect(splitPipeTableRow('| a | b\\| |')).toEqual(['a', 'b|']);
    expect(splitPipeTableRow('| a | b\\||')).toEqual(['a', 'b|']);
    expect(splitPipeTableRow('\\|a | b')).toEqual(['|a', 'b']);
  });

  it('preserves empty cells and leaves non-pipe backslash escapes for inline parsing', () => {
    expect(splitPipeTableRow('| | b |')).toEqual(['', 'b']);
    expect(splitPipeTableRow('| a | |')).toEqual(['a', '']);
    expect(splitPipeTableRow('|  |  |')).toEqual(['', '']);
    expect(splitPipeTableRow('||')).toEqual(['']);
    expect(splitPipeTableRow('|')).toEqual([]);
    expect(splitPipeTableRow('   ')).toEqual([]);
    expect(splitPipeTableRow('| \\*literal\\* | a\\\\b | a\\\\\\|b | `a\\\\|b` |')).toEqual([
      '\\*literal\\*',
      'a\\\\b',
      'a\\\\|b',
      '`a\\|b`',
    ]);
  });

  it('detects whether a line contains an unescaped pipe', () => {
    expect(hasUnescapedPipe('| a\\|b |')).toBe(true);
    expect(hasUnescapedPipe('| a\\|')).toBe(true);
    expect(hasUnescapedPipe('a\\|b | c')).toBe(true);
    expect(hasUnescapedPipe('a \\| b')).toBe(false);
    expect(hasUnescapedPipe('\\|')).toBe(false);
  });

  it('escapes pipes in table cell content so splitPipeTableRow restores original cells', () => {
    const cells = ['a|b', '$|x|$', '$\\|x\\|$', '[Q1 | Q2](workspace:/q1.md)'];
    const row = `| ${cells.map(escapePipeTableCell).join(' | ')} |`;
    expect(row).toBe('| a\\|b | $\\|x\\|$ | $\\\\|x\\\\|$ | [Q1 \\| Q2](workspace:/q1.md) |');
    expect(splitPipeTableRow(row)).toEqual(cells);
  });
});

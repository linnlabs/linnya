import { describe, expect, it } from 'vitest';
import { parsePipeTableMarkdown } from '../pipeTableParser';

describe('parsePipeTableMarkdown', () => {
  it('unescapes \\| inside cells, inline code and trailing cells without creating extra columns', () => {
    const markdown = [
      '| Head\\|1 | `H\\|2` |',
      '| :--- | ---: |',
      '| a\\|b | `x\\|y` |',
      '| \\*raw\\* | end\\|',
      '|  | a\\\\\\|b |',
      '| `c\\\\|d` |  |',
    ].join('\n');

    expect(parsePipeTableMarkdown(markdown)).toEqual({
      headerCells: ['Head|1', '`H|2`'],
      alignments: ['left', 'right'],
      bodyRows: [
        ['a|b', '`x|y`'],
        ['\\*raw\\*', 'end|'],
        ['', 'a\\\\|b'],
        ['`c\\|d`', ''],
      ],
    });
  });

  it('does not treat a line containing only escaped pipes as a table row', () => {
    expect(parsePipeTableMarkdown('foo \\| bar\n---')).toBeNull();

    const markdown = [
      '| Col1 | Col2 |',
      '| --- | --- |',
      '| a | b |',
      'trailing \\| paragraph',
    ].join('\n');

    expect(parsePipeTableMarkdown(markdown)).toEqual({
      headerCells: ['Col1', 'Col2'],
      alignments: [null, null],
      bodyRows: [['a', 'b']],
    });
  });
});

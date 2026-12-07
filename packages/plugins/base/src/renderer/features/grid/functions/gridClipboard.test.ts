import { describe, expect, it } from 'vitest';
import {
  DEFAULT_GRID_CELL_EDITOR_REGISTRY,
  resolveCellEditorRegistration,
} from './cellEditors';
import {
  DEFAULT_MAX_COPY_CELLS,
  DEFAULT_MAX_COPY_ROWS,
  formatCellForClipboard,
  neutralizeFormulaForExternalCopy,
  serializeClipboardMatrix,
  validateCopyRange,
} from './gridClipboard';

describe('gridClipboard', () => {
  const textReg = resolveCellEditorRegistration(DEFAULT_GRID_CELL_EDITOR_REGISTRY, 'text');
  const numberReg = resolveCellEditorRegistration(DEFAULT_GRID_CELL_EDITOR_REGISTRY, 'number');

  it('preserves quotes, embedded newlines, tabs, empty cells, and leading zeros in TSV and HTML', () => {
    const matrix = [
      [
        formatCellForClipboard('00123', textReg),
        formatCellForClipboard('含"引号"与\n换行', textReg),
        formatCellForClipboard(null, textReg),
        formatCellForClipboard('', textReg),
      ],
      [
        formatCellForClipboard('A\tB', textReg),
        formatCellForClipboard(-42.5, numberReg),
        formatCellForClipboard(0, numberReg),
        formatCellForClipboard(undefined, textReg),
      ],
    ];

    const payload = serializeClipboardMatrix(matrix);
    expect(payload.rowCount).toBe(2);
    expect(payload.colCount).toBe(4);
    expect(payload.text).toBe(
      ['00123\t"含""引号""与\n换行"\t\t', '"A\tB"\t-42.5\t0\t'].join('\n')
    );

    // HTML 保留表格结构、前导零文本格式提示、换行 <br>、空格子与原始值属性。
    expect(payload.html).toContain('<table data-base-grid="1"><tbody>');
    expect(payload.html).toContain('style="mso-number-format:\'\\@\'" data-base-raw="00123">00123</td>');
    expect(payload.html).toContain(
      'data-base-raw="含&quot;引号&quot;与&#10;换行">含"引号"与<br>换行</td>'
    );
    expect(payload.html).toContain('<td data-base-raw="-42.5">-42.5</td>');
    expect(payload.html).toContain('data-base-raw=""></td>');
  });

  it('neutralizes formula-like text for external spreadsheets while preserving negative numbers and raw internal data', () => {
    expect(neutralizeFormulaForExternalCopy('=SUM(A1:A5)', false)).toBe("'=SUM(A1:A5)");
    expect(neutralizeFormulaForExternalCopy('+1+2', false)).toBe("'+1+2");
    expect(neutralizeFormulaForExternalCopy('-cmd', false)).toBe("'-cmd");
    expect(neutralizeFormulaForExternalCopy('@IMPORT', false)).toBe("'@IMPORT");
    expect(neutralizeFormulaForExternalCopy('  =1+1', false)).toBe("'  =1+1");
    expect(neutralizeFormulaForExternalCopy('\t=1+1', false)).toBe("'\t=1+1");

    // 真实数字列的负数不加单引号，保证表格软件识别为数值。
    expect(neutralizeFormulaForExternalCopy('-128.5', true)).toBe('-128.5');
    // 文本列里写 "-128.5" 仍按文字防注入处理。
    expect(neutralizeFormulaForExternalCopy('-128.5', false)).toBe("'-128.5");

    const payload = serializeClipboardMatrix([
      [
        formatCellForClipboard('=HYPERLINK("http://example.com")', textReg),
        formatCellForClipboard(-99, numberReg),
      ],
    ]);
    expect(payload.text).toBe(`"'=HYPERLINK(""http://example.com"")"\t-99`);
    expect(payload.html).toContain(
      'data-base-raw="=HYPERLINK(&quot;http://example.com&quot;)">\'=HYPERLINK("http://example.com")</td>'
    );
  });

  it('enforces explicit row and cell limits before fetching large selections', () => {
    const within = validateCopyRange({
      startRow: 0,
      endRow: 99,
      startCol: 0,
      endCol: 9,
    });
    expect(within).toEqual({ ok: true, rowCount: 100, colCount: 10, cellCount: 1000 });

    const tooManyRows = validateCopyRange({
      startRow: 0,
      endRow: DEFAULT_MAX_COPY_ROWS,
      startCol: 0,
      endCol: 0,
    });
    expect(tooManyRows.ok).toBe(false);
    if (!tooManyRows.ok) {
      expect(tooManyRows.code).toBe('too_many_rows');
      expect(tooManyRows.message).toContain('10,000');
    }

    const tooManyCells = validateCopyRange({
      startRow: 0,
      endRow: 999,
      startCol: 0,
      endCol: 59, // 1000 × 60 = 60,000 > 50,000
    });
    expect(tooManyCells.ok).toBe(false);
    if (!tooManyCells.ok) {
      expect(tooManyCells.code).toBe('too_many_cells');
      expect(tooManyCells.cellCount).toBe(60_000);
      expect(tooManyCells.message).toContain(DEFAULT_MAX_COPY_CELLS.toLocaleString('en-US'));
    }
  });
});

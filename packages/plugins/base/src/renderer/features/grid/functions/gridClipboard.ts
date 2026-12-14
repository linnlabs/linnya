import type { JsonValue } from '@app/schemas';
import type {
  GridCellDisplayContext,
  GridCellEditorRegistration,
} from '../definitions/cellEditorRegistry';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { GridNormalizedBounds } from './gridSelection';

export const DEFAULT_MAX_COPY_ROWS = 10_000;
export const DEFAULT_MAX_COPY_CELLS = 50_000;
export const COPY_FETCH_CHUNK_ROWS = 200;

// 电子表格软件在单元格以这些字符开头（含可选前导空白/控制符）时会尝试按公式求值。
const FORMULA_TRIGGER_PATTERN = /^[\t\r\n ]*[=+\-@]/;

export interface GridCopyLimits {
  readonly maxRows: number;
  readonly maxCells: number;
}

export const DEFAULT_GRID_COPY_LIMITS: GridCopyLimits = {
  maxRows: DEFAULT_MAX_COPY_ROWS,
  maxCells: DEFAULT_MAX_COPY_CELLS,
};

export type GridCopyRangeValidation =
  | {
      readonly ok: true;
      readonly rowCount: number;
      readonly colCount: number;
      readonly cellCount: number;
    }
  | {
      readonly ok: false;
      readonly code: 'too_many_rows' | 'too_many_cells';
      readonly rowCount: number;
      readonly colCount: number;
      readonly cellCount: number;
      readonly message: string;
    };

export interface GridClipboardCell {
  readonly rawText: string;
  readonly isNumericValue: boolean;
}

export interface GridClipboardPayload {
  readonly text: string;
  readonly html: string;
  readonly rowCount: number;
  readonly colCount: number;
}

export type GridClipboardWriter = (payload: GridClipboardPayload) => Promise<void> | void;

export function validateCopyRange(
  bounds: Pick<GridNormalizedBounds, 'startRow' | 'endRow' | 'startCol' | 'endCol'>,
  limits: GridCopyLimits = DEFAULT_GRID_COPY_LIMITS,
  translate: GridTranslateFn = defaultGridMessageTranslate
): GridCopyRangeValidation {
  const rowCount = Math.max(0, bounds.endRow - bounds.startRow + 1);
  const colCount = Math.max(0, bounds.endCol - bounds.startCol + 1);
  const cellCount = rowCount * colCount;

  if (rowCount > limits.maxRows) {
    return {
      ok: false,
      code: 'too_many_rows',
      rowCount,
      colCount,
      cellCount,
      message: formatGridMessage(translate, 'base.grid.copy.tooManyRows', {
        maxRows: limits.maxRows.toLocaleString('en-US'),
        rowCount: rowCount.toLocaleString('en-US'),
      }),
    };
  }
  if (cellCount > limits.maxCells) {
    return {
      ok: false,
      code: 'too_many_cells',
      rowCount,
      colCount,
      cellCount,
      message: formatGridMessage(translate, 'base.grid.copy.tooManyCells', {
        maxCells: limits.maxCells.toLocaleString('en-US'),
        cellCount: cellCount.toLocaleString('en-US'),
      }),
    };
  }
  return {
    ok: true,
    rowCount,
    colCount,
    cellCount,
  };
}

/**
 * 对外复制到剪贴板时，把以 `=`、`+`、`-`、`@` 或前导制表/回车开头的文本转成纯文本前缀 `'`，
 * 防止外部表格软件执行公式；真实数字列里的负数保持原样不加前缀。
 */
export function neutralizeFormulaForExternalCopy(
  rawText: string,
  isRealNumericValue: boolean
): string {
  if (rawText.length === 0 || isRealNumericValue) {
    return rawText;
  }
  if (
    FORMULA_TRIGGER_PATTERN.test(rawText) ||
    rawText.startsWith('\t') ||
    rawText.startsWith('\r')
  ) {
    return `'${rawText}`;
  }
  return rawText;
}

/** 复制一格时写进剪贴板的文字：登记项给了复制写法就用它，否则与格子显示相同。 */
export function formatCellCopyText(
  registration: GridCellEditorRegistration,
  value: JsonValue | undefined,
  context?: GridCellDisplayContext
): string {
  return registration.formatCopy
    ? registration.formatCopy(value, context)
    : registration.formatDisplay(value, context);
}

export function formatCellForClipboard(
  value: JsonValue | undefined,
  registration: GridCellEditorRegistration
): GridClipboardCell {
  const isNumericValue =
    registration.numeric && typeof value === 'number' && Number.isFinite(value);
  return {
    rawText: formatCellCopyText(registration, value),
    isNumericValue,
  };
}

/**
 * 按 RFC 4180 对 TSV 单格转义：含制表符、换行或双引号时包双引号并将内部双引号翻倍，
 * 保留空格子、前导零与嵌在文本里的引号/换行。
 */
export function escapeTsvField(field: string): string {
  if (
    field.includes('\t') ||
    field.includes('\n') ||
    field.includes('\r') ||
    field.includes('"')
  ) {
    return `"${field.replace(/"/g, '""')}"`;
  }
  return field;
}

export function serializeClipboardMatrixToTsv(
  matrix: readonly (readonly GridClipboardCell[])[]
): string {
  return matrix
    .map(row =>
      row
        .map(cell =>
          escapeTsvField(neutralizeFormulaForExternalCopy(cell.rawText, cell.isNumericValue))
        )
        .join('\t')
    )
    .join('\n');
}

function escapeHtmlText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeHtmlAttribute(text: string): string {
  return escapeHtmlText(text)
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/\r/g, '&#13;')
    .replace(/\n/g, '&#10;')
    .replace(/\t/g, '&#9;');
}

function formatHtmlCellBody(text: string): string {
  return escapeHtmlText(text).replace(/\r\n|\r|\n/g, '<br>');
}

/**
 * 生成兼顾外部电子表格和表内无损回贴的 HTML 表格：
 * - 单元格正文经公式中性化并对文本格加 `mso-number-format:'\@'` 保住前导零；
 * - `data-base-raw` 保留未加前缀的原始文本，供本网格内部粘贴无损还原。
 */
export function serializeClipboardMatrixToHtml(
  matrix: readonly (readonly GridClipboardCell[])[]
): string {
  const rowsHtml = matrix
    .map(row => {
      const cellsHtml = row
        .map(cell => {
          const safeVisible = neutralizeFormulaForExternalCopy(cell.rawText, cell.isNumericValue);
          const rawAttr = ` data-base-raw="${escapeHtmlAttribute(cell.rawText)}"`;
          const textFormatAttr = cell.isNumericValue ? '' : ' style="mso-number-format:\'\\@\'"';
          return `<td${textFormatAttr}${rawAttr}>${formatHtmlCellBody(safeVisible)}</td>`;
        })
        .join('');
      return `<tr>${cellsHtml}</tr>`;
    })
    .join('');
  return `<table data-base-grid="1"><tbody>${rowsHtml}</tbody></table>`;
}

export function serializeClipboardMatrix(
  matrix: readonly (readonly GridClipboardCell[])[]
): GridClipboardPayload {
  const rowCount = matrix.length;
  const colCount = rowCount > 0 ? matrix[0].length : 0;
  return {
    text: serializeClipboardMatrixToTsv(matrix),
    html: serializeClipboardMatrixToHtml(matrix),
    rowCount,
    colCount,
  };
}

import type { JsonValue } from '@app/schemas';
import type { BaseWindowRow } from '@plugin/base/shared';
import type { GridCellEditorRegistry } from '../definitions/cellEditorRegistry';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  resolveGridText,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';
import { resolveCellEditorRegistration } from './cellEditors';
import type { GridNormalizedBounds } from './gridSelection';

/** 与共享端口 `BaseGridOperations.writeCells` 保持一致：单批最多 500 个不同行。 */
export const DEFAULT_MAX_PASTE_ROWS = 500;

export type GridBatchCellIssueCode =
  | 'invalid_value'
  | 'readonly'
  | 'out_of_bounds'
  | 'version_conflict'
  | 'not_found'
  | 'rejected';

export interface GridBatchCellChange {
  readonly rowIndex: number;
  readonly rowId: string;
  readonly columnId: string;
  readonly expectedVersion: number;
  readonly value: JsonValue;
}

export interface GridBatchCellIssue {
  readonly rowIndex: number;
  readonly rowId: string | null;
  readonly columnId: string | null;
  readonly code: GridBatchCellIssueCode;
  readonly message: string;
}

export interface GridPasteLimits {
  readonly maxRows: number;
}

export const DEFAULT_GRID_PASTE_LIMITS: GridPasteLimits = {
  maxRows: DEFAULT_MAX_PASTE_ROWS,
};

export interface GridRectBounds {
  readonly startRow: number;
  readonly endRow: number;
  readonly startCol: number;
  readonly endCol: number;
}

export type GridFillDirection = 'down' | 'right';

export interface GridFillPreview {
  readonly direction: GridFillDirection;
  readonly sourceBounds: GridRectBounds;
  readonly targetBounds: GridRectBounds;
  readonly fullBounds: GridRectBounds;
}

export type GridBatchPlanResult =
  | {
      readonly ok: true;
      readonly changes: readonly GridBatchCellChange[];
      readonly targetBounds: GridRectBounds;
    }
  | {
      readonly ok: false;
      readonly summaryMessage: string;
      readonly issues: readonly GridBatchCellIssue[];
      readonly targetBounds: GridRectBounds | null;
    };

const NAMED_HTML_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

function decodeHtmlEntities(input: string): string {
  return input.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, token: string) => {
    const lower = token.toLowerCase();
    if (lower.startsWith('#x')) {
      const codePoint = Number.parseInt(lower.slice(2), 16);
      return Number.isFinite(codePoint) ? String.fromCodePoint(codePoint) : match;
    }
    if (lower.startsWith('#')) {
      const codePoint = Number.parseInt(lower.slice(1), 10);
      return Number.isFinite(codePoint) ? String.fromCodePoint(codePoint) : match;
    }
    return NAMED_HTML_ENTITIES[lower] ?? match;
  });
}

function normalizeMatrixWidth(rows: string[][]): string[][] {
  if (rows.length === 0) return [];
  let maxCols = 0;
  for (const row of rows) {
    if (row.length > maxCols) maxCols = row.length;
  }
  if (maxCols === 0) return [];
  return rows.map(row => {
    if (row.length === maxCols) return row;
    const padded = row.slice();
    while (padded.length < maxCols) padded.push('');
    return padded;
  });
}

/**
 * 解析 RFC 4180 风格的 TSV 剪贴板文本：保留引号内换行/制表符、转义双引号、空格子、
 * 末尾空列与前导零，并把公式样文本原样视为普通字符串。
 */
export function parseTsvToMatrix(rawText: string): string[][] {
  if (rawText.length === 0) return [];

  // 电子表格软件复制时通常会在末尾附加一个单独换行；仅剥离这一个外层尾换行，不破坏带引号字段内的换行。
  const normalized = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let field = '';
  let inQuotes = false;
  let fieldStart = true;

  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i];
    if (inQuotes) {
      if (ch === '"') {
        if (normalized[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (fieldStart && ch === '"') {
      inQuotes = true;
      fieldStart = false;
      continue;
    }
    if (ch === '\t') {
      currentRow.push(field);
      field = '';
      fieldStart = true;
      continue;
    }
    if (ch === '\n') {
      // 忽略紧跟整块数据末尾的单个尾换行。
      if (i === normalized.length - 1 && currentRow.length === 0 && field.length === 0) {
        break;
      }
      currentRow.push(field);
      rows.push(currentRow);
      currentRow = [];
      field = '';
      fieldStart = true;
      continue;
    }
    field += ch;
    fieldStart = false;
  }

  if (currentRow.length > 0 || field.length > 0 || rows.length === 0) {
    // 若最后一行完全是单独尾换行造成的空尾行（已由循环末尾处理），这里只推入真实末行。
    const trailingEmptyAfterNewline =
      rows.length > 0 &&
      currentRow.length === 0 &&
      field.length === 0 &&
      normalized.endsWith('\n');
    if (!trailingEmptyAfterNewline) {
      currentRow.push(field);
      rows.push(currentRow);
    }
  }

  return normalizeMatrixWidth(rows);
}

/**
 * 解析剪贴板中的 HTML 表格片段；若是本网格复制出的 `data-base-grid="1"` 表格，
 * 优先读 `data-base-raw` 无损还原未加公式保护前缀的原值。
 */
export function parseHtmlTableToMatrix(html: string): string[][] | null {
  if (!html || !/<table\b/i.test(html)) return null;
  const tableMatch = html.match(/<table\b([^>]*)>([\s\S]*?)<\/table>/i);
  if (!tableMatch) return null;

  const isInternalTable = /\bdata-base-grid\s*=\s*["']?1["']?/i.test(tableMatch[1] ?? '');
  const tableBody = tableMatch[2] ?? '';
  const rowMatches = tableBody.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi);
  const rows: string[][] = [];

  for (const rowMatch of rowMatches) {
    const rowHtml = rowMatch[1] ?? '';
    const cellMatches = rowHtml.matchAll(/<(td|th)\b([^>]*)>([\s\S]*?)<\/\1>/gi);
    const cells: string[] = [];
    for (const cellMatch of cellMatches) {
      const attrs = cellMatch[2] ?? '';
      const inner = cellMatch[3] ?? '';
      if (isInternalTable) {
        const rawAttrMatch = attrs.match(/\bdata-base-raw\s*=\s*"([^"]*)"/i);
        if (rawAttrMatch) {
          cells.push(decodeHtmlEntities(rawAttrMatch[1]));
          continue;
        }
      }
      const withNewlines = inner
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/(p|div)>/gi, '\n')
        .replace(/<[^>]+>/g, '');
      const decoded = decodeHtmlEntities(withNewlines);
      // 仅去掉外层块级标签闭合附带的单一末尾换行，保留单元格内显式 <br> 换行。
      const cleaned =
        /<\/(p|div)>\s*$/i.test(inner) && decoded.endsWith('\n')
          ? decoded.slice(0, -1)
          : decoded;
      cells.push(cleaned);
    }
    if (cells.length > 0) {
      rows.push(cells);
    }
  }

  if (rows.length === 0) return null;
  return normalizeMatrixWidth(rows);
}

export function parseClipboardGrid(input: {
  readonly html?: string;
  readonly text?: string;
}): string[][] {
  if (input.html) {
    const htmlMatrix = parseHtmlTableToMatrix(input.html);
    if (htmlMatrix && htmlMatrix.length > 0) {
      return htmlMatrix;
    }
  }
  return parseTsvToMatrix(input.text ?? '');
}

/**
 * 粘贴展开规则：若剪贴板是单格且用户框选了多格，则把该单格铺满整个选区；
 * 否则以当前选区左上角（或活动格）为起点按剪贴板行列数展开。
 */
export function expandPasteMatrixToTarget(input: {
  readonly matrix: readonly (readonly string[])[];
  readonly selectionBounds: Pick<GridNormalizedBounds, 'startRow' | 'endRow' | 'startCol' | 'endCol'> | null;
  readonly activeCell: { readonly rowIndex: number; readonly columnIndex: number } | null;
}): { readonly targetBounds: GridRectBounds; readonly expandedMatrix: string[][] } | null {
  if (input.matrix.length === 0 || input.matrix[0].length === 0) return null;

  const startRow = input.selectionBounds?.startRow ?? input.activeCell?.rowIndex ?? null;
  const startCol = input.selectionBounds?.startCol ?? input.activeCell?.columnIndex ?? null;
  if (startRow === null || startCol === null) return null;

  const srcRows = input.matrix.length;
  const srcCols = input.matrix[0].length;
  const isSingleCellClipboard = srcRows === 1 && srcCols === 1;

  if (isSingleCellClipboard && input.selectionBounds) {
    const targetRows = input.selectionBounds.endRow - input.selectionBounds.startRow + 1;
    const targetCols = input.selectionBounds.endCol - input.selectionBounds.startCol + 1;
    const value = input.matrix[0][0];
    return {
      targetBounds: {
        startRow: input.selectionBounds.startRow,
        endRow: input.selectionBounds.endRow,
        startCol: input.selectionBounds.startCol,
        endCol: input.selectionBounds.endCol,
      },
      expandedMatrix: Array.from({ length: targetRows }, () =>
        Array.from({ length: targetCols }, () => value)
      ),
    };
  }

  return {
    targetBounds: {
      startRow,
      endRow: startRow + srcRows - 1,
      startCol,
      endCol: startCol + srcCols - 1,
    },
    expandedMatrix: input.matrix.map(row => row.slice()),
  };
}

/**
 * 填充柄只支持向下或向右拖；按偏移更大的主轴锁定单向目标区间，避免对角线误填。
 */
export function computeFillPreviewBounds(
  sourceBounds: GridRectBounds,
  pointerRowIndex: number,
  pointerColIndex: number
): GridFillPreview | null {
  const downDelta = pointerRowIndex - sourceBounds.endRow;
  const rightDelta = pointerColIndex - sourceBounds.endCol;
  if (downDelta <= 0 && rightDelta <= 0) return null;

  if (downDelta >= rightDelta) {
    const targetBounds: GridRectBounds = {
      startRow: sourceBounds.endRow + 1,
      endRow: pointerRowIndex,
      startCol: sourceBounds.startCol,
      endCol: sourceBounds.endCol,
    };
    return {
      direction: 'down',
      sourceBounds,
      targetBounds,
      fullBounds: {
        startRow: sourceBounds.startRow,
        endRow: pointerRowIndex,
        startCol: sourceBounds.startCol,
        endCol: sourceBounds.endCol,
      },
    };
  }

  const targetBounds: GridRectBounds = {
    startRow: sourceBounds.startRow,
    endRow: sourceBounds.endRow,
    startCol: sourceBounds.endCol + 1,
    endCol: pointerColIndex,
  };
  return {
    direction: 'right',
    sourceBounds,
    targetBounds,
    fullBounds: {
      startRow: sourceBounds.startRow,
      endRow: sourceBounds.endRow,
      startCol: sourceBounds.startCol,
      endCol: pointerColIndex,
    },
  };
}

/**
 * 填充柄严格照抄源选区的值（循环平铺，不推断 1、2、3 序列），复用粘贴的校验与原子写入路径。
 */
export function buildFillTargetMatrix(input: {
  readonly sourceBounds: GridRectBounds;
  readonly targetBounds: GridRectBounds;
  readonly visibleColumns: readonly BaseGridColumn[];
  readonly registry: GridCellEditorRegistry;
  readonly getRow: (rowIndex: number) => BaseWindowRow | undefined;
}): string[][] {
  const srcRows = input.sourceBounds.endRow - input.sourceBounds.startRow + 1;
  const srcCols = input.sourceBounds.endCol - input.sourceBounds.startCol + 1;
  const sourceDrafts: string[][] = [];

  for (let r = 0; r < srcRows; r += 1) {
    const row = input.getRow(input.sourceBounds.startRow + r);
    const line: string[] = [];
    for (let c = 0; c < srcCols; c += 1) {
      const col = input.visibleColumns[input.sourceBounds.startCol + c];
      if (!col || !row) {
        line.push('');
        continue;
      }
      const reg = resolveCellEditorRegistration(input.registry, col.type);
      line.push(reg.toDraft(row.cells[col.id]));
    }
    sourceDrafts.push(line);
  }

  const targetRows = input.targetBounds.endRow - input.targetBounds.startRow + 1;
  const targetCols = input.targetBounds.endCol - input.targetBounds.startCol + 1;
  return Array.from({ length: targetRows }, (_, r) =>
    Array.from({ length: targetCols }, (_, c) => sourceDrafts[r % srcRows][c % srcCols])
  );
}

/**
 * 依据当前视图可见行与可见列规划整批粘贴/填充：
 * - 隐藏列不在 `visibleColumns` 中，不占用输入格；
 * - 可见只读列占用对应输入格并报错，防止后续列错位左移；
 * - 只要存在任意越界、只读、缺行或类型不合格单元格，整批拒绝且返回全部问题格供界面逐格标注。
 */
export function planBatchCellChanges(input: {
  readonly targetBounds: GridRectBounds;
  readonly matrix: readonly (readonly string[])[];
  readonly visibleRowCount: number;
  readonly visibleColumns: readonly BaseGridColumn[];
  readonly registry: GridCellEditorRegistry;
  readonly getRow: (rowIndex: number) => BaseWindowRow | undefined;
  readonly limits?: GridPasteLimits;
  readonly translate?: GridTranslateFn;
}): GridBatchPlanResult {
  const limits = input.limits ?? DEFAULT_GRID_PASTE_LIMITS;
  const translate = input.translate ?? defaultGridMessageTranslate;
  const rowCount = input.matrix.length;
  const colCount = rowCount > 0 ? input.matrix[0].length : 0;

  if (rowCount === 0 || colCount === 0) {
    return {
      ok: false,
      summaryMessage: formatGridMessage(translate, 'base.grid.batch.emptyClipboard'),
      issues: [],
      targetBounds: null,
    };
  }

  if (rowCount > limits.maxRows) {
    return {
      ok: false,
      summaryMessage: formatGridMessage(translate, 'base.grid.batch.tooManyRows', {
        maxRows: limits.maxRows,
        rowCount,
      }),
      issues: [],
      targetBounds: input.targetBounds,
    };
  }

  const changes: GridBatchCellChange[] = [];
  const issues: GridBatchCellIssue[] = [];

  for (let r = 0; r < rowCount; r += 1) {
    const rowIndex = input.targetBounds.startRow + r;
    const isRowOutOfBounds = rowIndex < 0 || rowIndex >= input.visibleRowCount;
    const row = isRowOutOfBounds ? undefined : input.getRow(rowIndex);

    for (let c = 0; c < colCount; c += 1) {
      const colIndex = input.targetBounds.startCol + c;
      const column = input.visibleColumns[colIndex];
      const rawDraft = input.matrix[r][c] ?? '';

      if (isRowOutOfBounds) {
        issues.push({
          rowIndex,
          rowId: null,
          columnId: column?.id ?? null,
          code: 'out_of_bounds',
          message: formatGridMessage(translate, 'base.grid.batch.rowOutOfBounds', {
            row: rowIndex + 1,
            total: input.visibleRowCount,
          }),
        });
        continue;
      }

      if (!column) {
        issues.push({
          rowIndex,
          rowId: row?.rowId ?? null,
          columnId: null,
          code: 'out_of_bounds',
          message: formatGridMessage(translate, 'base.grid.batch.colOutOfBounds', {
            col: colIndex + 1,
            total: input.visibleColumns.length,
          }),
        });
        continue;
      }

      if (!row) {
        issues.push({
          rowIndex,
          rowId: null,
          columnId: column.id,
          code: 'not_found',
          message: formatGridMessage(translate, 'base.grid.batch.rowUnavailable', {
            row: rowIndex + 1,
          }),
        });
        continue;
      }

      const registration = resolveCellEditorRegistration(input.registry, column.type);
      if (column.readonly || !registration.editable) {
        issues.push({
          rowIndex,
          rowId: row.rowId,
          columnId: column.id,
          code: 'readonly',
          message: formatGridMessage(translate, 'base.grid.batch.readonlyColumn', {
            column: column.label,
          }),
        });
        continue;
      }

      const parsed = registration.parseDraft(rawDraft);
      if (!parsed.ok) {
        issues.push({
          rowIndex,
          rowId: row.rowId,
          columnId: column.id,
          code: 'invalid_value',
          message: formatGridMessage(translate, 'base.grid.batch.invalidCell', {
            column: column.label,
            reason: resolveGridText(translate, parsed.message),
          }),
        });
        continue;
      }

      const nextValue: JsonValue = parsed.value;
      changes.push({
        rowIndex,
        rowId: row.rowId,
        columnId: column.id,
        expectedVersion: row.version,
        value: nextValue,
      });
    }
  }

  if (issues.length > 0) {
    return {
      ok: false,
      summaryMessage: formatGridMessage(translate, 'base.grid.batch.summaryRejected', {
        count: issues.length,
        first: issues[0].message,
      }),
      issues,
      targetBounds: input.targetBounds,
    };
  }

  return {
    ok: true,
    changes,
    targetBounds: input.targetBounds,
  };
}

/**
 * 规划选区清空（Delete / Backspace / Cmd+X）批次：统一按协议写入 `null` 清格，
 * 与粘贴/填充共用同一上限（500 行）与全成/全退校验语义；显式只读列前置拒绝并逐格标出原因。
 */
export function planClearSelectionChanges(input: {
  readonly targetBounds: GridRectBounds;
  readonly visibleRowCount: number;
  readonly visibleColumns: readonly BaseGridColumn[];
  readonly getRow: (rowIndex: number) => BaseWindowRow | undefined;
  readonly limits?: GridPasteLimits;
  readonly translate?: GridTranslateFn;
}): GridBatchPlanResult {
  const limits = input.limits ?? DEFAULT_GRID_PASTE_LIMITS;
  const translate = input.translate ?? defaultGridMessageTranslate;
  const rowCount = input.targetBounds.endRow - input.targetBounds.startRow + 1;
  const colCount = input.targetBounds.endCol - input.targetBounds.startCol + 1;
  if (rowCount <= 0 || colCount <= 0) {
    return {
      ok: false,
      summaryMessage: formatGridMessage(translate, 'base.grid.batch.emptyClipboard'),
      issues: [],
      targetBounds: null,
    };
  }

  if (rowCount > limits.maxRows) {
    return {
      ok: false,
      summaryMessage: formatGridMessage(translate, 'base.grid.batch.tooManyRows', {
        maxRows: limits.maxRows,
        rowCount,
      }),
      issues: [],
      targetBounds: input.targetBounds,
    };
  }

  const changes: GridBatchCellChange[] = [];
  const issues: GridBatchCellIssue[] = [];

  for (let r = 0; r < rowCount; r += 1) {
    const rowIndex = input.targetBounds.startRow + r;
    const isRowOutOfBounds = rowIndex < 0 || rowIndex >= input.visibleRowCount;
    const row = isRowOutOfBounds ? undefined : input.getRow(rowIndex);

    for (let c = 0; c < colCount; c += 1) {
      const colIndex = input.targetBounds.startCol + c;
      const column = input.visibleColumns[colIndex];

      if (isRowOutOfBounds) {
        issues.push({
          rowIndex,
          rowId: null,
          columnId: column?.id ?? null,
          code: 'out_of_bounds',
          message: formatGridMessage(translate, 'base.grid.batch.rowOutOfBounds', {
            row: rowIndex + 1,
            total: input.visibleRowCount,
          }),
        });
        continue;
      }

      if (!column) {
        issues.push({
          rowIndex,
          rowId: row?.rowId ?? null,
          columnId: null,
          code: 'out_of_bounds',
          message: formatGridMessage(translate, 'base.grid.batch.colOutOfBounds', {
            col: colIndex + 1,
            total: input.visibleColumns.length,
          }),
        });
        continue;
      }

      if (!row) {
        issues.push({
          rowIndex,
          rowId: null,
          columnId: column.id,
          code: 'not_found',
          message: formatGridMessage(translate, 'base.grid.batch.rowUnavailable', {
            row: rowIndex + 1,
          }),
        });
        continue;
      }

      if (column.readonly) {
        issues.push({
          rowIndex,
          rowId: row.rowId,
          columnId: column.id,
          code: 'readonly',
          message: formatGridMessage(translate, 'base.grid.batch.readonlyColumn', {
            column: column.label,
          }),
        });
        continue;
      }

      changes.push({
        rowIndex,
        rowId: row.rowId,
        columnId: column.id,
        expectedVersion: row.version,
        value: null,
      });
    }
  }

  if (issues.length > 0) {
    return {
      ok: false,
      summaryMessage: formatGridMessage(translate, 'base.grid.batch.summaryRejected', {
        count: issues.length,
        first: issues[0].message,
      }),
      issues,
      targetBounds: input.targetBounds,
    };
  }

  return {
    ok: true,
    changes,
    targetBounds: input.targetBounds,
  };
}

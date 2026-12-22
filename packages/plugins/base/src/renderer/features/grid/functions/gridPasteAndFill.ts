import type { JsonValue } from '@app/schemas';
import { isNumberStorageColumn, isSystemColumn, type BaseWindowRow } from '@plugin/base/shared';
import type { GridCellEditorRegistry } from '../definitions/cellEditorRegistry';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  resolveGridText,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';
import { resolveCellEditorRegistration } from './cellEditors';
import { isStructuredColumnType } from './cellValueParsing';
import type { GridRectBounds } from './gridClipboardParsing';

export {
  expandPasteMatrixToTarget,
  parseClipboardGrid,
  parseHtmlTableToMatrix,
  parseTsvToMatrix,
  type GridRectBounds,
} from './gridClipboardParsing';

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

export type GridFillDirection = 'down' | 'right';

export interface GridFillPreview {
  readonly direction: GridFillDirection;
  readonly sourceBounds: GridRectBounds;
  readonly targetBounds: GridRectBounds;
  readonly fullBounds: GridRectBounds;
}

export interface GridBatchAppendRowCell {
  readonly columnId: string;
  readonly value: JsonValue;
}

export interface GridBatchAppendRow {
  readonly targetRowIndex: number;
  readonly cells: readonly GridBatchAppendRowCell[];
}

export type GridPasteAppendPlanResult =
  | {
      readonly ok: true;
      readonly existingChanges: readonly GridBatchCellChange[];
      readonly appendRows: readonly GridBatchAppendRow[];
      readonly missingRowCount: number;
      readonly targetBounds: GridRectBounds;
    }
  | {
      readonly ok: false;
      readonly summaryMessage: string;
      readonly issues: readonly GridBatchCellIssue[];
      readonly targetBounds: GridRectBounds | null;
    };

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

function cloneJsonValue(value: JsonValue): JsonValue {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(cloneJsonValue);
  const copy: Record<string, JsonValue> = {};
  for (const [key, entry] of Object.entries(value)) {
    copy[key] = cloneJsonValue(entry);
  }
  return copy;
}

function canCopyTypedFillValueDirectly(
  sourceCol: BaseGridColumn,
  targetCol: BaseGridColumn
): boolean {
  if (sourceCol.id === targetCol.id) return true;
  if (sourceCol.type !== targetCol.type) return false;
  if (sourceCol.type === 'relation') {
    return (
      sourceCol.targetTableId !== undefined &&
      sourceCol.targetTableId === targetCol.targetTableId
    );
  }
  return (
    sourceCol.type === 'datetime' ||
    isStructuredColumnType(sourceCol.type)
  );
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
  readonly translate?: GridTranslateFn;
}): string[][] {
  const translate = input.translate ?? defaultGridMessageTranslate;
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
      line.push(
        reg.toDraft(row.cells[col.id], {
          column: col,
          presentationText: row.presentation?.[col.id]?.text,
          translate,
        })
      );
    }
    sourceDrafts.push(line);
  }

  const targetRows = input.targetBounds.endRow - input.targetBounds.startRow + 1;
  const targetCols = input.targetBounds.endCol - input.targetBounds.startCol + 1;
  return Array.from({ length: targetRows }, (_, r) =>
    Array.from({ length: targetCols }, (_, c) => sourceDrafts[r % srcRows][c % srcCols])
  );
}

type CellPlanResolution =
  | { readonly ok: true; readonly value: JsonValue }
  | { readonly ok: false; readonly code: GridBatchCellIssueCode; readonly message: string };

/**
 * 目标里要略过的系统列：值由系统写，整行复制粘贴、清空时不该因为它们整批失败。
 * 目标只有系统列时不略过，照只读列拒绝并说明原因，免得操作没有任何反应。
 */
function skippedSystemColumns(columns: readonly BaseGridColumn[], startCol: number, colCount: number) {
  const system = columns
    .slice(startCol, startCol + colCount)
    .filter(column => isSystemColumn(column.type));
  return new Set(system.length < colCount ? system.map(column => column.id) : []);
}

function planGridBoundsBatch(input: {
  readonly targetBounds: GridRectBounds;
  readonly rowCount: number;
  readonly colCount: number;
  readonly visibleRowCount: number;
  readonly visibleColumns: readonly BaseGridColumn[];
  readonly getRow: (rowIndex: number) => BaseWindowRow | undefined;
  readonly limits?: GridPasteLimits;
  readonly translate?: GridTranslateFn;
  readonly resolveCell: (params: {
    readonly relRow: number;
    readonly relCol: number;
    readonly row: BaseWindowRow;
    readonly column: BaseGridColumn;
    readonly translate: GridTranslateFn;
  }) => CellPlanResolution;
}): GridBatchPlanResult {
  const limits = input.limits ?? DEFAULT_GRID_PASTE_LIMITS;
  const translate = input.translate ?? defaultGridMessageTranslate;

  if (input.rowCount <= 0 || input.colCount <= 0) {
    return {
      ok: false,
      summaryMessage: formatGridMessage(translate, 'base.grid.batch.emptyClipboard'),
      issues: [],
      targetBounds: null,
    };
  }

  if (input.rowCount > limits.maxRows) {
    return {
      ok: false,
      summaryMessage: formatGridMessage(translate, 'base.grid.batch.tooManyRows', {
        maxRows: limits.maxRows,
        rowCount: input.rowCount,
      }),
      issues: [],
      targetBounds: input.targetBounds,
    };
  }

  const changes: GridBatchCellChange[] = [];
  const issues: GridBatchCellIssue[] = [];
  const skipped = skippedSystemColumns(
    input.visibleColumns,
    input.targetBounds.startCol,
    input.colCount
  );

  for (let r = 0; r < input.rowCount; r += 1) {
    const rowIndex = input.targetBounds.startRow + r;
    const isRowOutOfBounds = rowIndex < 0 || rowIndex >= input.visibleRowCount;
    const row = isRowOutOfBounds ? undefined : input.getRow(rowIndex);

    for (let c = 0; c < input.colCount; c += 1) {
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

      if (skipped.has(column.id)) continue;

      const resolved = input.resolveCell({
        relRow: r,
        relCol: c,
        row,
        column,
        translate,
      });
      if (!resolved.ok) {
        issues.push({
          rowIndex,
          rowId: row.rowId,
          columnId: column.id,
          code: resolved.code,
          message: resolved.message,
        });
        continue;
      }

      changes.push({
        rowIndex,
        rowId: row.rowId,
        columnId: column.id,
        expectedVersion: row.version,
        value: resolved.value,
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

function resolvePastedMatrixCell(params: {
  readonly rawDraft: string;
  readonly column: BaseGridColumn;
  readonly registry: GridCellEditorRegistry;
  readonly translate: GridTranslateFn;
}): CellPlanResolution {
  const registration = resolveCellEditorRegistration(params.registry, params.column.type);
  if (params.column.readonly || !registration.editable) {
    return {
      ok: false,
      code: 'readonly',
      message: formatGridMessage(params.translate, 'base.grid.batch.readonlyColumn', {
        column: params.column.label,
      }),
    };
  }
  const parseFn = registration.parsePaste ?? registration.parseDraft;
  const parsed = parseFn(params.rawDraft, { column: params.column, translate: params.translate });
  if (!parsed.ok) {
    return {
      ok: false,
      code: 'invalid_value',
      message: formatGridMessage(params.translate, 'base.grid.batch.invalidCell', {
        column: params.column.label,
        reason: resolveGridText(params.translate, parsed.message),
      }),
    };
  }
  return { ok: true, value: parsed.value };
}

/**
 * 依据当前视图可见行与可见列规划整批粘贴：
 * - 隐藏列不在 `visibleColumns` 中，不占用输入格；
 * - 可见只读列占用对应输入格并报错，防止后续列错位左移；系统列同样占位，但只略过不报错；
 * - 按各列在 `CellEditorRegistry` 登记的共享语义解析规则转换粘贴文本；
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
  const rowCount = input.matrix.length;
  const colCount = rowCount > 0 ? input.matrix[0].length : 0;
  return planGridBoundsBatch({
    targetBounds: input.targetBounds,
    rowCount,
    colCount,
    visibleRowCount: input.visibleRowCount,
    visibleColumns: input.visibleColumns,
    getRow: input.getRow,
    limits: input.limits,
    translate: input.translate,
    resolveCell({ relRow, relCol, column, translate }) {
      return resolvePastedMatrixCell({
        rawDraft: input.matrix[relRow][relCol] ?? '',
        column,
        registry: input.registry,
        translate,
      });
    },
  });
}

/**
 * 规划“允许超出表底新增行”的粘贴批次：
 * - 先对全部既有行与待新增行的每一个目标单元格执行列越界、只读与类型校验；
 * - 任一格校验失败即整批拒绝（不会新增任何空行，也不写任何单元格）；
 * - 全部合法时拆分为 `existingChanges` 与 `appendRows`，供确认后先建行再原子写入。
 */
export function planBatchPasteWithAppend(input: {
  readonly targetBounds: GridRectBounds;
  readonly matrix: readonly (readonly string[])[];
  readonly visibleRowCount: number;
  readonly visibleColumns: readonly BaseGridColumn[];
  readonly registry: GridCellEditorRegistry;
  readonly getRow: (rowIndex: number) => BaseWindowRow | undefined;
  readonly limits?: GridPasteLimits;
  readonly translate?: GridTranslateFn;
}): GridPasteAppendPlanResult {
  const limits = input.limits ?? DEFAULT_GRID_PASTE_LIMITS;
  const translate = input.translate ?? defaultGridMessageTranslate;
  const rowCount = input.matrix.length;
  const colCount = rowCount > 0 ? input.matrix[0].length : 0;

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

  if (input.targetBounds.startRow < 0 || input.targetBounds.startRow > input.visibleRowCount) {
    return {
      ok: false,
      summaryMessage: formatGridMessage(translate, 'base.grid.batch.rowOutOfBounds', {
        row: input.targetBounds.startRow + 1,
        total: input.visibleRowCount,
      }),
      issues: [
        {
          rowIndex: input.targetBounds.startRow,
          rowId: null,
          columnId: input.visibleColumns[input.targetBounds.startCol]?.id ?? null,
          code: 'out_of_bounds',
          message: formatGridMessage(translate, 'base.grid.batch.rowOutOfBounds', {
            row: input.targetBounds.startRow + 1,
            total: input.visibleRowCount,
          }),
        },
      ],
      targetBounds: input.targetBounds,
    };
  }

  const existingChanges: GridBatchCellChange[] = [];
  const appendRows: GridBatchAppendRow[] = [];
  const issues: GridBatchCellIssue[] = [];
  const skipped = skippedSystemColumns(input.visibleColumns, input.targetBounds.startCol, colCount);

  for (let r = 0; r < rowCount; r += 1) {
    const rowIndex = input.targetBounds.startRow + r;
    const isAppendRow = rowIndex >= input.visibleRowCount;
    const row = isAppendRow ? undefined : input.getRow(rowIndex);
    const appendCells: GridBatchAppendRowCell[] = [];

    for (let c = 0; c < colCount; c += 1) {
      const colIndex = input.targetBounds.startCol + c;
      const column = input.visibleColumns[colIndex];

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

      if (!isAppendRow && !row) {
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

      if (skipped.has(column.id)) continue;

      const resolved = resolvePastedMatrixCell({
        rawDraft: input.matrix[r][c] ?? '',
        column,
        registry: input.registry,
        translate,
      });
      if (!resolved.ok) {
        issues.push({
          rowIndex,
          rowId: row?.rowId ?? null,
          columnId: column.id,
          code: resolved.code,
          message: resolved.message,
        });
        continue;
      }

      if (isAppendRow) {
        appendCells.push({ columnId: column.id, value: resolved.value });
      } else if (row) {
        existingChanges.push({
          rowIndex,
          rowId: row.rowId,
          columnId: column.id,
          expectedVersion: row.version,
          value: resolved.value,
        });
      }
    }

    if (isAppendRow) {
      appendRows.push({ targetRowIndex: rowIndex, cells: appendCells });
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
    existingChanges,
    appendRows,
    missingRowCount: appendRows.length,
    targetBounds: input.targetBounds,
  };
}

/**
 * 规划填充柄（向下或向右）批次：
 * - 同列或兼容结构化/日期时间列直接深拷贝结构化原值，避免无损信息因转文本丢失；
 * - 跨不同列类型（如文本向右填进数字、状态、日期列）按目标列的共享粘贴解析规则校验，任一格不合格则整批拒绝。
 */
export function planFillCellChanges(input: {
  readonly sourceBounds: GridRectBounds;
  readonly targetBounds: GridRectBounds;
  readonly visibleRowCount: number;
  readonly visibleColumns: readonly BaseGridColumn[];
  readonly registry: GridCellEditorRegistry;
  readonly getSourceRow: (rowIndex: number) => BaseWindowRow | undefined;
  readonly getTargetRow: (rowIndex: number) => BaseWindowRow | undefined;
  readonly limits?: GridPasteLimits;
  readonly translate?: GridTranslateFn;
}): GridBatchPlanResult {
  const srcRows = input.sourceBounds.endRow - input.sourceBounds.startRow + 1;
  const srcCols = input.sourceBounds.endCol - input.sourceBounds.startCol + 1;
  const targetRows = input.targetBounds.endRow - input.targetBounds.startRow + 1;
  const targetCols = input.targetBounds.endCol - input.targetBounds.startCol + 1;
  if (srcRows <= 0 || srcCols <= 0) {
    return planGridBoundsBatch({
      targetBounds: input.targetBounds,
      rowCount: 0,
      colCount: 0,
      visibleRowCount: input.visibleRowCount,
      visibleColumns: input.visibleColumns,
      getRow: input.getTargetRow,
      limits: input.limits,
      translate: input.translate,
      resolveCell: () => ({ ok: true, value: null }),
    });
  }

  return planGridBoundsBatch({
    targetBounds: input.targetBounds,
    rowCount: targetRows,
    colCount: targetCols,
    visibleRowCount: input.visibleRowCount,
    visibleColumns: input.visibleColumns,
    getRow: input.getTargetRow,
    limits: input.limits,
    translate: input.translate,
    resolveCell({ relRow, relCol, column, translate }) {
      const targetReg = resolveCellEditorRegistration(input.registry, column.type);
      if (column.readonly || !targetReg.editable) {
        return {
          ok: false,
          code: 'readonly',
          message: formatGridMessage(translate, 'base.grid.batch.readonlyColumn', {
            column: column.label,
          }),
        };
      }
      const srcRowIdx = input.sourceBounds.startRow + (relRow % srcRows);
      const srcColIdx = input.sourceBounds.startCol + (relCol % srcCols);
      const sourceCol = input.visibleColumns[srcColIdx];
      const sourceRow = input.getSourceRow(srcRowIdx);
      if (!sourceCol || !sourceRow) {
        return { ok: true, value: null };
      }
      const rawSourceValue = sourceRow.cells[sourceCol.id];
      const hasCorruptNumberValue =
        isNumberStorageColumn(column.type) &&
        rawSourceValue !== null &&
        rawSourceValue !== undefined &&
        (typeof rawSourceValue !== 'number' || !Number.isFinite(rawSourceValue));
      if (!hasCorruptNumberValue && canCopyTypedFillValueDirectly(sourceCol, column)) {
        return {
          ok: true,
          value: rawSourceValue === undefined ? null : cloneJsonValue(rawSourceValue),
        };
      }
      // 数字存储的列之间（数字、货币、百分比、评分、自动编号）照抄存储的数：各列草稿写法不同
      // （百分比草稿写百分数），按源列草稿转写会差一百倍。改用目标列自己的草稿往返一次，
      // 值不变，目标列的规则（例如评分只收范围内的整数）照常校验。
      const sameNumber =
        isNumberStorageColumn(sourceCol.type) &&
        isNumberStorageColumn(column.type) &&
        typeof rawSourceValue === 'number';
      const parsed = sameNumber
        ? targetReg.parseDraft(targetReg.toDraft(rawSourceValue, { column, translate }), {
            column,
            translate,
          })
        : (targetReg.parsePaste ?? targetReg.parseDraft)(
            resolveCellEditorRegistration(input.registry, sourceCol.type).toDraft(rawSourceValue, {
              column: sourceCol,
              presentationText: sourceRow.presentation?.[sourceCol.id]?.text,
              translate,
            }),
            { column, translate }
          );
      if (!parsed.ok) {
        return {
          ok: false,
          code: 'invalid_value',
          message: formatGridMessage(translate, 'base.grid.batch.invalidCell', {
            column: column.label,
            reason: resolveGridText(translate, parsed.message),
          }),
        };
      }
      return { ok: true, value: parsed.value };
    },
  });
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
  const rowCount = input.targetBounds.endRow - input.targetBounds.startRow + 1;
  const colCount = input.targetBounds.endCol - input.targetBounds.startCol + 1;
  return planGridBoundsBatch({
    targetBounds: input.targetBounds,
    rowCount,
    colCount,
    visibleRowCount: input.visibleRowCount,
    visibleColumns: input.visibleColumns,
    getRow: input.getRow,
    limits: input.limits,
    translate: input.translate,
    resolveCell({ column, translate }) {
      if (column.readonly || isSystemColumn(column.type)) {
        return {
          ok: false,
          code: 'readonly',
          message: formatGridMessage(translate, 'base.grid.batch.readonlyColumn', {
            column: column.label,
          }),
        };
      }
      return { ok: true, value: null };
    },
  });
}

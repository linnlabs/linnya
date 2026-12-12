import type { BaseWindowRow } from '@plugin/base/shared';
import type {
  GridCellEditorRegistration,
  GridCellEditorRegistry,
} from '../definitions/cellEditorRegistry';
import type { GridTranslateFn } from '../definitions/gridMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';
import { resolveCellEditorRegistration } from './cellEditors';
import { parseAssetsValue, parseRelationValue } from './cellValueParsing';

/** 看板与画廊单张卡片最多展示的正文字段行数，超出部分统一折叠为「还有 N 项」。 */
export const CARD_MAX_VISIBLE_FIELDS = 6;

const CARD_FIELD_ROW_HEIGHT_PX = 22;
const CARD_FIELD_ROW_GAP_PX = 4;
const CARD_FIELDS_TOP_GAP_PX = 6;
const CARD_OVERFLOW_ROW_HEIGHT_PX = 18;

/**
 * 判断某一行在卡片上该字段是否有可展示的非空值；
 * 只有标签没有值的空字段不出现在看板或画廊卡片中。
 */
export function hasCardFieldValue(params: {
  readonly row: BaseWindowRow;
  readonly column: BaseGridColumn;
  readonly registration: GridCellEditorRegistration;
  readonly translate: GridTranslateFn;
}): boolean {
  const { row, column, registration, translate } = params;
  const value = row.cells[column.id];
  const presentationText = row.presentation?.[column.id]?.text;
  const kind = registration.displayKind ?? column.type;

  if (value === null || value === undefined) return false;

  if (kind === 'checkbox') {
    return typeof value === 'boolean';
  }
  if (kind === 'number') {
    return typeof value === 'number' && Number.isFinite(value);
  }
  if (kind === 'image') {
    const parsed = parseAssetsValue(value);
    return Boolean(parsed && parsed.assetIds.length > 0);
  }
  if (kind === 'relation') {
    const parsed = parseRelationValue(value);
    return Boolean(
      (parsed && parsed.targets.length > 0) || (presentationText && presentationText.trim().length > 0)
    );
  }
  if (kind === 'multi_select') {
    return Array.isArray(value) && value.some(item => typeof item === 'string' && item.length > 0);
  }
  if (kind === 'select' || kind === 'status') {
    return typeof value === 'string' && value.trim().length > 0;
  }

  return (
    registration
      .formatDisplay(value, {
        column,
        presentationText,
        translate,
      })
      .trim().length > 0
  );
}

export interface ResolvedCardFields {
  readonly visible: readonly BaseGridColumn[];
  readonly omittedCount: number;
}

/**
 * 过滤掉当前行上的空值字段，并按卡片上限截断多余字段返回省略数量。
 */
export function resolveVisibleCardFields(params: {
  readonly row: BaseWindowRow | undefined;
  readonly columns: readonly BaseGridColumn[];
  readonly editorRegistry: GridCellEditorRegistry;
  readonly translate: GridTranslateFn;
  readonly maxFields?: number;
}): ResolvedCardFields {
  const { row, columns, editorRegistry, translate, maxFields = CARD_MAX_VISIBLE_FIELDS } = params;
  if (!row || columns.length === 0 || maxFields <= 0) {
    return { visible: [], omittedCount: 0 };
  }

  const nonEmpty: BaseGridColumn[] = [];
  for (const column of columns) {
    const registration = resolveCellEditorRegistration(editorRegistry, column.type);
    if (hasCardFieldValue({ row, column, registration, translate })) {
      nonEmpty.push(column);
    }
  }

  if (nonEmpty.length <= maxFields) {
    return { visible: nonEmpty, omittedCount: 0 };
  }
  return {
    visible: nonEmpty.slice(0, maxFields),
    omittedCount: nonEmpty.length - maxFields,
  };
}

/**
 * 按单张卡片实际可见的非空字段数与省略行精确计算字段区块高度，
 * 空字段既不渲染，也不再为每张卡片预留固定空高度。
 */
export function computeActualCardFieldsBlockHeight(
  visibleFieldCount: number,
  hasOverflowRow: boolean
): number {
  const count = Math.max(0, Math.floor(visibleFieldCount));
  if (count === 0) return 0;
  const rowsHeight = count * CARD_FIELD_ROW_HEIGHT_PX + (count - 1) * CARD_FIELD_ROW_GAP_PX;
  const overflowHeight = hasOverflowRow ? CARD_FIELD_ROW_GAP_PX + CARD_OVERFLOW_ROW_HEIGHT_PX : 0;
  return CARD_FIELDS_TOP_GAP_PX + rowsHeight + overflowHeight;
}

/**
 * 按视图配置的卡片字段数（受上限与省略行约束）计算字段区块总高度，
 * 供固定高度估算或未加载占位卡片使用，同时保证任意字段数量下标题不被挤压、底部不被截断。
 */
export function computeCardFieldsBlockHeight(
  configuredFieldCount: number,
  maxFields: number = CARD_MAX_VISIBLE_FIELDS
): {
  readonly cappedFieldCount: number;
  readonly hasOverflowRow: boolean;
  readonly blockHeight: number;
} {
  const normalized = Math.max(0, Math.floor(configuredFieldCount));
  const safeMax = Math.max(0, Math.floor(maxFields));
  const cappedFieldCount = Math.min(safeMax, normalized);
  const hasOverflowRow = normalized > safeMax && safeMax > 0;
  if (cappedFieldCount === 0) {
    return { cappedFieldCount: 0, hasOverflowRow: false, blockHeight: 0 };
  }

  return {
    cappedFieldCount,
    hasOverflowRow,
    blockHeight: computeActualCardFieldsBlockHeight(cappedFieldCount, hasOverflowRow),
  };
}

export function formatCardField(
  row: BaseWindowRow, column: BaseGridColumn, registration: GridCellEditorRegistration, translate: GridTranslateFn
): string {
  return registration.formatDisplay(row.cells[column.id], {
    column, presentationText: row.presentation?.[column.id]?.text, translate,
  });
}

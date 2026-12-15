import type { JsonValue } from '@app/schemas';
import type { BaseColumnTypeId, BaseWindowRow } from '@plugin/base/shared';
import type { BaseGridColumn } from '../definitions/gridTypes';

export const BATCH_SET_COLUMN_CHUNK_SIZE = 500;
export { MAX_BULK_EDIT_ROWS as BATCH_SET_COLUMN_MAX_ROWS } from '../../../../shared/definitions/rowWindow';

/** 批量编辑时用一个文本框、按格子登记项解析草稿的列类型。 */
export const REGISTRATION_DRAFT_COLUMN_TYPES: readonly BaseColumnTypeId[] = [
  'currency',
  'percent',
  'phone',
  'email',
  'rating',
  'color',
];

export const BATCH_SET_SUPPORTED_COLUMN_TYPES: ReadonlySet<BaseColumnTypeId> = new Set<BaseColumnTypeId>([
  'text',
  'number',
  'date',
  'checkbox',
  'select',
  'status',
  'multi_select',
  'assignee',
  // 以下列在批量编辑里写一段文字，按格子同一套规则解析（百分比 25 即 25%）。
  ...REGISTRATION_DRAFT_COLUMN_TYPES,
]);

export function isBatchEditableColumn(
  column: Pick<BaseGridColumn, 'type' | 'readonly'>
): boolean {
  return !column.readonly && BATCH_SET_SUPPORTED_COLUMN_TYPES.has(column.type);
}

export function listBatchEditableColumns(
  columns: readonly BaseGridColumn[]
): readonly BaseGridColumn[] {
  return columns.filter(isBatchEditableColumn);
}

export function chunkBatchRows<T>(
  rows: readonly T[],
  chunkSize: number = BATCH_SET_COLUMN_CHUNK_SIZE
): readonly (readonly T[])[] {
  const safeSize = Math.max(1, Math.floor(chunkSize));
  const chunks: (readonly T[])[] = [];
  for (let i = 0; i < rows.length; i += safeSize) {
    chunks.push(rows.slice(i, i + safeSize));
  }
  return chunks;
}

/** 行在标题列上给人看的文字：先用显示文字，再用原值；都没有时为 null，由调用方决定怎么称呼。 */
export function windowRowTitle(row: BaseWindowRow, titleColumnId: string): string | null {
  const pres = row.presentation?.[titleColumnId]?.text?.trim();
  if (pres) return pres;
  const raw = row.cells[titleColumnId];
  if (typeof raw === 'string' && raw.trim().length > 0) return raw.trim();
  if (typeof raw === 'number' || typeof raw === 'boolean') return String(raw);
  return null;
}

export function formatBatchConflictRowLabel(input: {
  readonly rowId?: string;
  readonly rows: readonly BaseWindowRow[];
  readonly titleColumnId?: string;
}): string {
  const { rowId, rows, titleColumnId } = input;
  if (!rowId) return '';
  const idx = rows.findIndex(r => r.rowId === rowId);
  if (idx >= 0) {
    return (titleColumnId ? windowRowTitle(rows[idx], titleColumnId) : null) ?? `#${idx + 1}`;
  }
  return rowId;
}

export function normalizeInitialBatchDraftValue(column: BaseGridColumn): JsonValue {
  switch (column.type) {
    case 'checkbox':
      return true;
    case 'multi_select':
      return [];
    case 'text':
      return '';
    default:
      return null;
  }
}

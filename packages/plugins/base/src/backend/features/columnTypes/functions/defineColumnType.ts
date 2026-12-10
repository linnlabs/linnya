import { BASE_COLUMN_QUERY_CAPABILITIES } from '../../../../shared/definitions/queryCapabilities';
import type { JsonValue } from '@app/schemas';
import type { SemanticRecordValue } from '@plugin/backend/semanticRecords';
import type { z } from 'zod';
import type {
  BaseColumnContext,
  BaseColumnTypeDefinition,
  BaseColumnTypeId,
  BaseStorageKind,
} from '../../../../shared/definitions/columnTypes';

type StoredCell = JsonValue & SemanticRecordValue;
type ParsedCell<T> = { ok: true; value: T | null } | { ok: false; message: string };

export type ColumnRule<T> = {
  storage: BaseStorageKind;
  schema: z.ZodType<T>;
  expected: string | ((column: BaseColumnContext) => string);
  targets: readonly BaseColumnTypeId[];
  accepts?: (value: T, column: BaseColumnContext) => boolean;
  empty?: (value: T) => boolean;
  text: (value: T, column: BaseColumnContext) => string;
  sort: ((value: T, column: BaseColumnContext) => string | number | null) | null;
  /** 校验前把人能读懂的输入换成存储身份，例如选项名换成选项 ID；无法唯一对应时原样交给校验报错。 */
  input?: (raw: unknown, column: BaseColumnContext) => unknown;
};

export function defineColumnType<Id extends BaseColumnTypeId, T extends StoredCell>(
  id: Id,
  rule: ColumnRule<T>
) {
  function parse(input: unknown, column: BaseColumnContext): ParsedCell<T> {
    if (input === null) return { ok: true, value: null };
    const parsed = rule.schema.safeParse(rule.input ? rule.input(input, column) : input);
    if (parsed.success) {
      // 空集合和空字符串按记录合同清格。false、0 和“不重复”都有独立含义。
      if (rule.empty?.(parsed.data)) return { ok: true, value: null };
      if (!rule.accepts || rule.accepts(parsed.data, column))
        return { ok: true, value: parsed.data };
    }
    return {
      ok: false,
      message: `${column.label ? `「${column.label}」` : '此列'}需要${typeof rule.expected === 'string' ? rule.expected : rule.expected(column)}。`,
    };
  }
  function checked(value: JsonValue, column: BaseColumnContext) {
    const result = parse(value, column);
    if (!result.ok) throw new Error(result.message);
    return result.value;
  }
  const definition: BaseColumnTypeDefinition<Id> = {
    id,
    storage: rule.storage,
    comparisons: BASE_COLUMN_QUERY_CAPABILITIES[id].comparisons,
    validate(input, column) {
      const parsed = parse(input, column);
      return parsed.ok ? { ok: true } : parsed;
    },
    displayText(input, column) {
      const value = checked(input, column);
      return value === null ? '' : rule.text(value, column);
    },
    sortKey(input, column) {
      const value = checked(input, column);
      return value === null || !rule.sort ? null : rule.sort(value, column);
    },
    canConvertTo(target) {
      return target === id || rule.targets.includes(target);
    },
  };
  return { ...definition, parse, sortable: rule.sort !== null };
}

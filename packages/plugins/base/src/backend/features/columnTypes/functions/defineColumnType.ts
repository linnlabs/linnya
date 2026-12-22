import { BASE_COLUMN_QUERY_CAPABILITIES } from '../../../../shared/definitions/queryCapabilities';
import type { JsonValue } from '@app/schemas';
import type { SemanticRecordValue } from '@plugin/backend/semanticRecords';
import type { z } from 'zod';
import {
  BASE_COLUMN_STORAGE,
  type BaseColumnContext,
  type BaseColumnTypeDefinition,
  type BaseColumnTypeId,
} from '../../../../shared/definitions/columnTypes';

type StoredCell = JsonValue & SemanticRecordValue;
type ParsedCell<T> = { ok: true; value: T | null } | { ok: false; message: string };

export type ColumnRule<T> = {
  schema: z.ZodType<T>;
  expected: string | ((column: BaseColumnContext) => string);

  /** 存储值和新写入都必须满足，例如选项须存在；不满足的存储值读不出来。 */
  accepts?: (value: T, column: BaseColumnContext) => boolean;
  /**
   * 只约束新写入，例如邮箱格式、评分范围。
   * 同存储的改型（文字改邮箱、数字改评分）和共享字段的其他入口会留下不合这条的旧值，
   * 读取时按存储原样显示，不能因此让整张表读不出来。
   */
  writeAccepts?: (value: T, column: BaseColumnContext) => boolean;
  /** 只有系统能写的列（自动编号）：人和 Agent 的任何写入（含清空）都以这句说明拒绝。 */
  systemOnly?: (column: BaseColumnContext) => string;
  empty?: (value: T) => boolean;
  text: (value: T, column: BaseColumnContext) => string;
  /**
   * 给人看的一行文字，和网格格子的写法一致（货币 `¥1,234.50`、百分比按列的小数位）。
   * 详情里不在网格窗口中的格子（改动记录的旧值、被引用摘要）用它；省略时与给 Agent 的 `text` 相同。
   */
  label?: (value: T, column: BaseColumnContext) => string;
  /**
   * 行读回（网格窗口与命令行）里 `presentation.sortKey` 的取值，读者可在本地比较。
   * 列能不能在视图里排序只看共享的列查询能力表，与这里有没有规则无关。
   */
  sort: ((value: T, column: BaseColumnContext) => string | number | null) | null;
  /** 校验前把人能读懂的输入换成存储身份，例如选项名换成选项 ID；无法唯一对应时原样交给校验报错。 */
  input?: (raw: unknown, column: BaseColumnContext) => unknown;
  /** CSV 导出的文字；省略时写存储原值。百分比写成 `25%`，重新导入时不会被当成 0.25%。 */
  csv?: (value: T, column: BaseColumnContext) => string;
};

export function defineColumnType<Id extends BaseColumnTypeId, T extends StoredCell>(
  id: Id,
  rule: ColumnRule<T>
) {
  const acceptedValue = (column: BaseColumnContext) =>
    typeof rule.expected === 'string' ? rule.expected : rule.expected(column);
  const expected = (column: BaseColumnContext) =>
    `${column.label ? `「${column.label}」` : '此列'}需要${acceptedValue(column)}。`;
  /** 写入：命令、粘贴、导入、界面编辑都走这里。 */
  function parse(input: unknown, column: BaseColumnContext): ParsedCell<T> {
    if (rule.systemOnly) return { ok: false, message: rule.systemOnly(column) };
    if (input === null) return { ok: true, value: null };
    const parsed = rule.schema.safeParse(rule.input ? rule.input(input, column) : input);
    if (parsed.success) {
      // 空集合和空字符串按记录合同清格。false、0 和“不重复”都有独立含义。
      if (rule.empty?.(parsed.data)) return { ok: true, value: null };
      if (
        (!rule.accepts || rule.accepts(parsed.data, column)) &&
        (!rule.writeAccepts || rule.writeAccepts(parsed.data, column))
      )
        return { ok: true, value: parsed.data };
    }
    return { ok: false, message: expected(column) };
  }
  /** 读取存储值。存储层已经保证类型，这里不重复新写入才有的约束。 */
  function readStored(input: JsonValue, column: BaseColumnContext): T | null | undefined {
    if (input === null) return null;
    const parsed = rule.schema.safeParse(input);
    if (!parsed.success || (rule.accepts && !rule.accepts(parsed.data, column))) return undefined;
    return rule.empty?.(parsed.data) ? null : parsed.data;
  }
  function read(input: JsonValue, column: BaseColumnContext): T | null {
    const value = readStored(input, column);
    if (value === undefined) throw new Error(expected(column));
    return value;
  }
  const definition: BaseColumnTypeDefinition<Id> = {
    id,
    storage: BASE_COLUMN_STORAGE[id],
    comparisons: BASE_COLUMN_QUERY_CAPABILITIES[id].comparisons,
    validate(input, column) {
      const parsed = parse(input, column);
      return parsed.ok ? { ok: true } : parsed;
    },
    displayText(input, column) {
      const value = read(input, column);
      return value === null ? '' : rule.text(value, column);
    },
    sortKey(input, column) {
      const value = read(input, column);
      return value === null || !rule.sort ? null : rule.sort(value, column);
    },
  };
  return {
    ...definition,
    acceptedValue,
    parse,
    /** 给人看的一行文字，空格子返回空串；见 ColumnRule.label。 */
    storedLabel(input: JsonValue, column: BaseColumnContext): string | undefined {
      const value = readStored(input, column);
      if (value === undefined) return undefined;
      if (value === null) return '';
      return (rule.label ?? rule.text)(value, column);
    },
    /** CSV 导出读存储值，空格子返回空串。 */
    csvText(input: JsonValue, column: BaseColumnContext): string {
      const value = read(input, column);
      if (value === null) return '';
      return rule.csv ? rule.csv(value, column) : String(value);
    },
  };
}

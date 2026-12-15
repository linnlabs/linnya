import type { BaseColumnFormat } from '../../definitions/columnOperations';

export interface ColumnNumberFormatOptions {
  /** 没设小数位时的上限（例如统计均值），避免长尾浮点。 */
  readonly fallbackMaxFractionDigits?: number;
  /**
   * 界面语言。只有给了它，列上开着的大数缩写才生效：后端给 Agent 和命令行的文字不缩写，
   * Agent 拿到“123.5万”没法算；复制出去的文字也不缩写，粘回来才是原值。
   */
  readonly abbreviateLocale?: string;
}

/**
 * 数字列按列格式显示，界面与后端 presentation 共用：
 * - 显式指定小数位时固定该精度；没指定时按调用方的上限，再没有就原样显示；
 * - 前缀、后缀只作展示修饰，不缩放原值；
 * - 大数缩写按界面语言：中文写万、亿，其他写 K、M、B，缩写后最多留 1 位小数（123.5万），
 *   缩写本来就是为了好读，再多位反而失去意义，所以不跟列的小数位。
 */
export function formatColumnNumber(
  value: number,
  settings: BaseColumnFormat | undefined,
  options: ColumnNumberFormatOptions = {}
): string {
  if (!Number.isFinite(value)) return String(value);
  const safeValue = Object.is(value, -0) ? 0 : value;
  const { prefix = '', suffix = '', decimalPlaces, useGrouping = false } = settings ?? {};
  if (settings?.abbreviate === true && options.abbreviateLocale !== undefined) {
    const locale = options.abbreviateLocale.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en-US';
    const compact = new Intl.NumberFormat(locale, {
      notation: 'compact',
      maximumFractionDigits: 1,
      useGrouping,
    }).format(safeValue);
    return `${prefix}${compact}${suffix}`;
  }
  const precision: Intl.NumberFormatOptions =
    decimalPlaces !== undefined
      ? { minimumFractionDigits: decimalPlaces, maximumFractionDigits: decimalPlaces }
      : options.fallbackMaxFractionDigits !== undefined
        ? { maximumFractionDigits: options.fallbackMaxFractionDigits }
        : { maximumSignificantDigits: 21 };
  return `${prefix}${new Intl.NumberFormat('en-US', { useGrouping, ...precision }).format(safeValue)}${suffix}`;
}

/**
 * 把本列格式写出的数字文字还原成可解析的数字文字：去掉本列自己的前缀、后缀。
 * 复制格子得到 `约 1,234 件`，粘回同一列要读回 1234，所以只认这一列设置里的修饰，
 * 不猜别的单位；千分位由通用数字规则处理。
 */
export function stripColumnNumberAffixes(text: string, settings: BaseColumnFormat | undefined): string {
  let rest = text.trim();
  const prefix = settings?.prefix?.trim() ?? '';
  const suffix = settings?.suffix?.trim() ?? '';
  if (prefix && rest.startsWith(prefix)) rest = rest.slice(prefix.length).trimStart();
  if (suffix && rest.endsWith(suffix)) rest = rest.slice(0, rest.length - suffix.length).trimEnd();
  return rest;
}

import type { BaseColumnFormat } from '@plugin/base/shared';
import type { BaseGridColumn } from '../definitions/gridTypes';

export interface ResolvedNumberFormat {
  readonly decimalPlaces?: number;
  readonly useGrouping: boolean;
  readonly prefix: string;
  readonly suffix: string;
}

export function resolveColumnNumberFormat(
  column?: Pick<BaseGridColumn, 'settings' | 'decimalPlaces'>
): ResolvedNumberFormat {
  const settings: BaseColumnFormat | undefined = column?.settings;
  const decimalPlaces =
    typeof settings?.decimalPlaces === 'number'
      ? settings.decimalPlaces
      : typeof column?.decimalPlaces === 'number'
        ? column.decimalPlaces
        : undefined;
  return {
    ...(decimalPlaces !== undefined ? { decimalPlaces } : {}),
    useGrouping: settings?.useGrouping === true,
    prefix: settings?.prefix ?? '',
    suffix: settings?.suffix ?? '',
  };
}

/**
 * 按列格式设置渲染数值，与后端 presentation.ts 保持一致：
 * - 显式指定小数位时固定展示该精度；
 * - 未指定小数位且调用方给出默认上限（例如统计均值）时采用该上限避免长尾浮点；
 * - 单位前缀/后缀只作展示修饰，不缩放原数值。
 */
export function formatNumberWithColumnFormat(
  value: number,
  column?: Pick<BaseGridColumn, 'settings' | 'decimalPlaces'>,
  options?: { readonly fallbackMaxFractionDigits?: number }
): string {
  if (!Number.isFinite(value)) return String(value);
  const safeValue = Object.is(value, -0) ? 0 : value;
  const { prefix, suffix, decimalPlaces, useGrouping } = resolveColumnNumberFormat(column);
  const precision: Intl.NumberFormatOptions =
    decimalPlaces !== undefined
      ? {
          minimumFractionDigits: decimalPlaces,
          maximumFractionDigits: decimalPlaces,
        }
      : options?.fallbackMaxFractionDigits !== undefined
        ? {
            maximumFractionDigits: options.fallbackMaxFractionDigits,
          }
        : {
            maximumSignificantDigits: 21,
          };
  const formatted = new Intl.NumberFormat('en-US', { useGrouping, ...precision }).format(safeValue);
  return `${prefix}${formatted}${suffix}`;
}

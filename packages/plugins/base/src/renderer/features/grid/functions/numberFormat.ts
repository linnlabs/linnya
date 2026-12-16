import type { BaseColumnFormat } from '@plugin/base/shared';
import type { BaseGridColumn } from '../definitions/gridTypes';
import { formatColumnNumber } from '../../../../shared/features/displayColumns/numberDisplay';

export interface ResolvedNumberFormat {
  readonly decimalPlaces?: number;
  readonly useGrouping: boolean;
  readonly prefix: string;
  readonly suffix: string;
}

export function resolveColumnNumberFormat(
  column?: Pick<BaseGridColumn, 'settings'>
): ResolvedNumberFormat {
  const settings: BaseColumnFormat | undefined = column?.settings;
  const decimalPlaces = settings?.decimalPlaces;
  return {
    ...(decimalPlaces !== undefined ? { decimalPlaces } : {}),
    useGrouping: settings?.useGrouping === true,
    prefix: settings?.prefix ?? '',
    suffix: settings?.suffix ?? '',
  };
}

/**
 * 按列格式设置渲染数值，与后端 presentation.ts 共用 `formatColumnNumber`。
 * 传了界面语言（`locale`）才按列设置做大数缩写；复制、编辑草稿这类要原值的地方不传。
 */
export function formatNumberWithColumnFormat(
  value: number,
  column?: Pick<BaseGridColumn, 'settings'>,
  options?: { readonly fallbackMaxFractionDigits?: number; readonly locale?: string }
): string {
  return formatColumnNumber(value, column?.settings, {
    ...(options?.fallbackMaxFractionDigits !== undefined
      ? { fallbackMaxFractionDigits: options.fallbackMaxFractionDigits }
      : {}),
    ...(options?.locale !== undefined ? { abbreviateLocale: options.locale } : {}),
  });
}

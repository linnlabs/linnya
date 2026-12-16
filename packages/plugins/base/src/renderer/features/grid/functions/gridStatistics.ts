import {
  isNumberStorageColumn,
  type BaseColumnStatistics,
  type BaseStatistic,
} from '@plugin/base/shared';
import { formatCurrency, formatPercent } from '../../../../shared/features/displayColumns/displayValues';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridMessageKey,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';
import { formatNumberWithColumnFormat } from './numberFormat';
import { currentUiLocale } from '../../../shared/functions/uiLocale';

export type GridStatisticChoice = 'none' | BaseStatistic;

const GENERAL_STATISTIC_CHOICES: readonly GridStatisticChoice[] = ['none', 'filled', 'unfilled'];
const NUMBER_STATISTIC_CHOICES: readonly GridStatisticChoice[] = [
  'none',
  'filled',
  'unfilled',
  'sum',
  'average',
  'min',
  'max',
];

const STATISTIC_LABEL_KEYS: Readonly<Record<GridStatisticChoice, GridMessageKey>> = {
  none: 'base.grid.statistics.none',
  filled: 'base.grid.statistics.filled',
  unfilled: 'base.grid.statistics.unfilled',
  sum: 'base.grid.statistics.sum',
  average: 'base.grid.statistics.average',
  min: 'base.grid.statistics.min',
  max: 'base.grid.statistics.max',
};

export function getAvailableStatisticsForColumn(
  column: Pick<BaseGridColumn, 'type'>
): readonly GridStatisticChoice[] {
  return isNumberStorageColumn(column.type) ? NUMBER_STATISTIC_CHOICES : GENERAL_STATISTIC_CHOICES;
}

export function isStatisticAllowedForColumn(
  column: Pick<BaseGridColumn, 'type'>,
  stat: BaseStatistic
): boolean {
  if (stat === 'filled' || stat === 'unfilled') return true;
  return isNumberStorageColumn(column.type);
}

export function getStatisticLabel(
  choice: GridStatisticChoice,
  translate: GridTranslateFn = defaultGridMessageTranslate
): string {
  return formatGridMessage(translate, STATISTIC_LABEL_KEYS[choice]);
}

export interface FormattedStatisticCell {
  readonly label: string;
  readonly valueText: string;
}

/**
 * 合计和均值沿用列的显示：货币带币种、百分比带 %。
 * 评分和自动编号的均值不是一个评分或号码，按普通数字显示，不套星形或前缀。
 */
function statisticNumberText(
  value: number,
  column: Pick<BaseGridColumn, 'type' | 'settings'>,
  options?: { readonly average?: boolean }
): string {
  if (column.type === 'currency') return formatCurrency(value, column.settings);
  if (column.type === 'percent') return formatPercent(value, column.settings);
  // 合计、均值跟格子一样按列设置缩写（列开着缩写时 123.5万），读数时与表里看到的同一量级。
  return formatNumberWithColumnFormat(value, column.type === 'number' ? column : undefined, {
    locale: currentUiLocale(),
    ...(options?.average ? { fallbackMaxFractionDigits: 2 } : {}),
  });
}

export function formatStatisticCellDisplay(input: {
  readonly stat: BaseStatistic;
  readonly stats: BaseColumnStatistics | undefined;
  readonly column: Pick<BaseGridColumn, 'type' | 'settings'>;
  readonly translate?: GridTranslateFn;
}): FormattedStatisticCell {
  const translate = input.translate ?? defaultGridMessageTranslate;
  const label = getStatisticLabel(input.stat, translate);
  if (!input.stats) {
    return { label, valueText: '—' };
  }
  switch (input.stat) {
    case 'filled':
      return { label, valueText: String(input.stats.filled) };
    case 'unfilled':
      return { label, valueText: String(input.stats.unfilled) };
    case 'sum': {
      const numeric = input.stats.numeric;
      if (!numeric) return { label, valueText: '—' };
      return {
        label,
        valueText: statisticNumberText(numeric.sum, input.column),
      };
    }
    case 'average': {
      const numeric = input.stats.numeric;
      if (!numeric || numeric.average === null) return { label, valueText: '—' };
      return {
        label,
        valueText: statisticNumberText(numeric.average, input.column, { average: true }),
      };
    }
    case 'min': {
      const numeric = input.stats.numeric;
      if (!numeric || numeric.min === null) return { label, valueText: '—' };
      return {
        label,
        valueText: statisticNumberText(numeric.min, input.column),
      };
    }
    case 'max': {
      const numeric = input.stats.numeric;
      if (!numeric || numeric.max === null) return { label, valueText: '—' };
      return {
        label,
        valueText: statisticNumberText(numeric.max, input.column),
      };
    }
  }
}

export function normalizeActiveStatisticsMap(
  raw: Readonly<Record<string, BaseStatistic>> | undefined,
  columns: readonly Pick<BaseGridColumn, 'id' | 'type'>[]
): Readonly<Record<string, BaseStatistic>> {
  if (!raw) return {};
  const colById = new Map(columns.map(col => [col.id, col] as const));
  const normalized: Record<string, BaseStatistic> = {};
  for (const [columnId, stat] of Object.entries(raw)) {
    const col = colById.get(columnId);
    if (!col) continue;
    if (isStatisticAllowedForColumn(col, stat)) {
      normalized[columnId] = stat;
    }
  }
  return normalized;
}

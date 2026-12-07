import type { BaseColumnStatistics, BaseStatistic } from '@plugin/base/shared';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridMessageKey,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';
import { formatNumberWithColumnFormat } from './numberFormat';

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
  return column.type === 'number' ? NUMBER_STATISTIC_CHOICES : GENERAL_STATISTIC_CHOICES;
}

export function isStatisticAllowedForColumn(
  column: Pick<BaseGridColumn, 'type'>,
  stat: BaseStatistic
): boolean {
  if (stat === 'filled' || stat === 'unfilled') return true;
  return column.type === 'number';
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

export function formatStatisticCellDisplay(input: {
  readonly stat: BaseStatistic;
  readonly stats: BaseColumnStatistics | undefined;
  readonly column: Pick<BaseGridColumn, 'type' | 'settings' | 'decimalPlaces'>;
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
        valueText: formatNumberWithColumnFormat(numeric.sum, input.column),
      };
    }
    case 'average': {
      const numeric = input.stats.numeric;
      if (!numeric || numeric.average === null) return { label, valueText: '—' };
      return {
        label,
        valueText: formatNumberWithColumnFormat(numeric.average, input.column, {
          fallbackMaxFractionDigits: 2,
        }),
      };
    }
    case 'min': {
      const numeric = input.stats.numeric;
      if (!numeric || numeric.min === null) return { label, valueText: '—' };
      return {
        label,
        valueText: formatNumberWithColumnFormat(numeric.min, input.column),
      };
    }
    case 'max': {
      const numeric = input.stats.numeric;
      if (!numeric || numeric.max === null) return { label, valueText: '—' };
      return {
        label,
        valueText: formatNumberWithColumnFormat(numeric.max, input.column),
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

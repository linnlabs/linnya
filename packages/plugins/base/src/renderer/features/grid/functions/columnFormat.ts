import {
  BASE_COLUMN_FORMAT_KEYS,
  type BaseColumnFormat,
  type BaseColumnTypeId,
  type BaseRowQuery,
} from '@plugin/base/shared';
import type { BaseGridColumn } from '../definitions/gridTypes';
import { ratingMaxOf } from '../../../../shared/features/displayColumns/displayValues';

/** 带专属显示设置（币种、小数位、评分上限、编号前缀与位数）的列类型，设置面板按类型渲染。 */
export type DisplaySettingsColumnType = 'currency' | 'percent' | 'rating' | 'autonumber';
export function isDisplaySettingsColumnType(
  type: BaseColumnTypeId
): type is DisplaySettingsColumnType {
  return type === 'currency' || type === 'percent' || type === 'rating' || type === 'autonumber';
}

/** 编辑列对话框里单独画格式控件的两种列：数字的小数位、千分位与前后缀，文字的单行或多行。 */
export function isFormatEditableColumnType(type: BaseColumnTypeId): type is 'number' | 'text' {
  return type === 'number' || type === 'text';
}

type MutableColumnFormat = { -readonly [Key in keyof BaseColumnFormat]: BaseColumnFormat[Key] };

function copyFormatKey<Key extends keyof BaseColumnFormat>(
  target: MutableColumnFormat,
  source: BaseColumnFormat,
  key: Key
): void {
  const value = source[key];
  // 空串的前缀、后缀等于没设；留着会让“没改过”的列和“清空过”的列比较起来不相等。
  if (value === undefined || value === '') return;
  target[key] = value;
}

/**
 * 本类型认的显示设置，键按共享表 BASE_COLUMN_FORMAT_KEYS 的次序排列，可直接比较是否改动。
 * 只取本类型的键：改型前留下的其他类型设置（例如数字列的千分位）不算本列当前的设置，
 * 撤回快照里带上它们会被后端按“不适用于此列”拒绝。不补默认值，没设过的键保持缺省，
 * 免得打开再保存就被当成一次改动。
 */
export function columnFormatOf(
  type: BaseColumnTypeId,
  settings: BaseColumnFormat = {}
): BaseColumnFormat {
  const result: MutableColumnFormat = {};
  for (const key of BASE_COLUMN_FORMAT_KEYS[type]) copyFormatKey(result, settings, key);
  return result;
}

export function sameColumnFormat(
  type: BaseColumnTypeId,
  a: BaseColumnFormat | undefined,
  b: BaseColumnFormat | undefined
): boolean {
  return JSON.stringify(columnFormatOf(type, a)) === JSON.stringify(columnFormatOf(type, b));
}

/** 编辑列对话框里格式控件的草稿；数字和文字各用其中几项，四种显示设置列用 typeSettings。 */
export interface ColumnFormatDraft {
  readonly multiline: boolean;
  readonly decimalPlaces: number | null;
  readonly useGrouping: boolean;
  readonly abbreviate: boolean;
  readonly prefix: string;
  readonly suffix: string;
  /** 货币、百分比、评分、自动编号的显示设置草稿；其他类型不用。 */
  readonly typeSettings: BaseColumnFormat;
}

/** 按列当前的设置填好对话框草稿。没设的开关按关、没设的小数位按“自动”。 */
export function columnFormatDraftOf(
  column: Pick<BaseGridColumn, 'type' | 'settings'>
): ColumnFormatDraft {
  const settings = column.settings ?? {};
  return {
    multiline: settings.multiline === true,
    decimalPlaces: settings.decimalPlaces ?? null,
    useGrouping: settings.useGrouping === true,
    abbreviate: settings.abbreviate === true,
    prefix: settings.prefix ?? '',
    suffix: settings.suffix ?? '',
    typeSettings: isDisplaySettingsColumnType(column.type)
      ? columnFormatOf(column.type, settings)
      : {},
  };
}

/**
 * 对话框草稿相对列当前设置改出来的新格式；没有改动返回 null。
 * 数字、文字按草稿字段逐项比较（与打开时的草稿比，避免“缺省”与“显式关”算成改动）；
 * 显示设置列按本类型的键比较。其余类型在对话框里没有格式控件。
 */
export function editedColumnFormat(
  column: Pick<BaseGridColumn, 'type' | 'settings'>,
  draft: ColumnFormatDraft
): BaseColumnFormat | null {
  const initial = columnFormatDraftOf(column);
  if (column.type === 'text') {
    return draft.multiline === initial.multiline ? null : { multiline: draft.multiline };
  }
  if (column.type === 'number') {
    const unchanged =
      draft.decimalPlaces === initial.decimalPlaces &&
      draft.useGrouping === initial.useGrouping &&
      draft.abbreviate === initial.abbreviate &&
      draft.prefix === initial.prefix &&
      draft.suffix === initial.suffix;
    if (unchanged) return null;
    return columnFormatOf('number', {
      ...(draft.decimalPlaces !== null ? { decimalPlaces: draft.decimalPlaces } : {}),
      useGrouping: draft.useGrouping,
      // 关着就不写，与没设过的列比较时相等；对话框从草稿重建整份数字设置，新加的数字键都要在这里带上。
      ...(draft.abbreviate ? { abbreviate: true } : {}),
      prefix: draft.prefix,
      suffix: draft.suffix,
    });
  }
  if (isDisplaySettingsColumnType(column.type)) {
    return sameColumnFormat(column.type, draft.typeSettings, column.settings)
      ? null
      : columnFormatOf(column.type, draft.typeSettings);
  }
  return null;
}

/**
 * 评分上限要调低到几；没调低（调高、不变、不是评分列）返回 null。
 * 调低前要先数有多少格超过新上限：那些格的数据不动，但不再画成星，改成按数字显示。
 */
export function loweredRatingMax(
  column: Pick<BaseGridColumn, 'type' | 'settings'>,
  next: BaseColumnFormat
): number | null {
  if (column.type !== 'rating') return null;
  const max = ratingMaxOf(next);
  return max < ratingMaxOf(column.settings) ? max : null;
}

/** 数超过评分上限 max 的格：按“大于 max”数整张表，不受当前视图筛选影响。 */
export function ratingsAboveQuery(containerId: string, columnId: string, max: number): BaseRowQuery {
  return {
    containerId,
    filter: { kind: 'all', terms: [{ kind: 'gt', fieldId: columnId, value: max }] },
    sorts: [],
  };
}

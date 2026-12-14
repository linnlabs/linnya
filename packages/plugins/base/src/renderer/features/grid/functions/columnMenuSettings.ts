import {
  BASE_COLOR_DISPLAYS,
  BASE_CURRENCY_CODES,
  BASE_DATE_FORMATS,
  BASE_PERCENT_DISPLAYS,
  BASE_RATING_ICONS,
  BASE_RATING_MAX_RANGE,
  BASE_RECURRENCE_DISPLAYS,
  BASE_TIME_FORMATS,
  BASE_URL_DISPLAYS,
  type BaseChoiceDisplay,
  type BaseColumnFormat,
  type BaseDateFormat,
} from '@plugin/base/shared';
import {
  formatCalendarDayText,
  formatClockText,
} from '../../../../shared/features/displayColumns/dateDisplay';
import {
  currencyDecimals,
  currencyOf,
  formatCurrency,
  formatPercent,
  ratingMaxOf,
} from '../../../../shared/features/displayColumns/displayValues';
import { formatColumnMenuMessage } from '../definitions/columnMenuMessages';
import {
  currencyName,
  formatColumnFormatMessage,
  type ColumnFormatMessageKey,
} from '../definitions/columnFormatMessages';
import { currentUiLocale } from '../../../shared/functions/uiLocale';
import type {
  GridColumnEditSection,
  GridColumnMenuSpecialNode,
} from '../definitions/columnMenuTypes';
import { formatGridMessage, type GridTranslateFn } from '../definitions/gridMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';
import { columnFormatOf } from './columnFormat';
import { resolveColumnChoiceDisplay } from './gridColumnMenu';
import { formatNumberWithColumnFormat } from './numberFormat';

/**
 * 菜单里能直接改的列设置（数据合同不变，只把编辑列对话框里已有的设置提到菜单上）。
 *
 * 每个“几选一”的项带的命令是选中后整份设置；当前项带的是原样的设置，再点一次不写入，
 * 免得把“没设、用默认值”改写成显式的默认值。
 */

type Item = Extract<GridColumnMenuSpecialNode, { readonly kind: 'item' }>;

interface SettingsContext {
  readonly column: BaseGridColumn;
  readonly translate: GridTranslateFn;
}

/** 数字格式示例用的数：位数多、带小数，千分位和小数位的差别一眼能看出。 */
const SAMPLE_NUMBER = 1234567.891;
const SAMPLE_CURRENCY = 1234.5;
const SAMPLE_PERCENT = 0.12345;
/** 日期示例用的日子与时刻（2026-12-14 14:30）；相对日期的示例把这一天当“今天”，再列一个 3 天后。 */
const SAMPLE_DAY = '2026-12-14';
const SAMPLE_DAY_LATER = '2026-12-17';
const SAMPLE_MOMENT = new Date(2026, 11, 14, 14, 30);
/** 数字列菜单里直接列出的小数位；其余位数在“更多格式…”里设。 */
const NUMBER_MENU_DECIMALS = [0, 1, 2] as const;
/** 货币、百分比的小数位与编辑列对话框给的范围相同。 */
const DISPLAY_DECIMALS = [0, 1, 2, 3, 4] as const;

function settingsOf(column: BaseGridColumn): BaseColumnFormat {
  return column.settings ?? {};
}

/** 把一处设置改成 next 后的整份设置；next 与当前相同时原样返回，再点一次不写入。 */
function formatWith(
  column: BaseGridColumn,
  patch: BaseColumnFormat,
  isCurrent: boolean
): BaseColumnFormat {
  const current = settingsOf(column);
  return columnFormatOf(column.type, isCurrent ? current : { ...current, ...patch });
}

function choiceItem(
  ctx: SettingsContext,
  id: string,
  label: string,
  patch: BaseColumnFormat,
  isCurrent: boolean,
  example?: string
): Item {
  return {
    kind: 'item',
    id,
    label,
    command: { kind: 'format', settings: formatWith(ctx.column, patch, isCurrent) },
    ...(isCurrent ? { selected: true } : {}),
    ...(example !== undefined ? { example } : {}),
  };
}

function toggleItem(
  ctx: SettingsContext,
  id: string,
  label: string,
  on: boolean,
  patch: BaseColumnFormat,
  example?: string
): Item {
  return {
    kind: 'item',
    id,
    label,
    command: { kind: 'format', settings: formatWith(ctx.column, patch, false) },
    toggle: true,
    ...(on ? { selected: true } : {}),
    ...(example !== undefined ? { example } : {}),
  };
}

/**
 * “几选一”的格式子菜单（日期格式、显示为、图标……）。选回默认值时写成“没设”，
 * 与从没改过的列一样，设置里不留显式的默认值。
 */
function choiceSubmenu<Value extends string>(
  ctx: SettingsContext,
  spec: {
    readonly id: string;
    readonly title: string;
    readonly values: readonly Value[];
    readonly current: Value | undefined;
    readonly label: (value: Value) => string;
    readonly patch: (value: Value | undefined) => BaseColumnFormat;
    readonly example?: (value: Value) => string;
  }
): GridColumnMenuSpecialNode {
  const [defaultValue] = spec.values;
  const current = spec.current ?? defaultValue;
  return {
    kind: 'submenu',
    id: spec.id,
    label: spec.title,
    children: spec.values.map(value =>
      choiceItem(
        ctx,
        `${spec.id}-${value}`,
        spec.label(value),
        spec.patch(value === defaultValue ? undefined : value),
        value === current,
        spec.example?.(value)
      )
    ),
  };
}

function formatOptionLabel(ctx: SettingsContext, key: ColumnFormatMessageKey): string {
  return formatColumnFormatMessage(ctx.translate, key);
}

function displayAsTitle(ctx: SettingsContext): string {
  return formatColumnMenuMessage(ctx.translate, 'base.grid.column.menu.displayAs');
}

function editColumnItem(id: string, label: string, section: GridColumnEditSection): Item {
  return { kind: 'item', id, label, command: { kind: 'editColumn', section } };
}

function decimalLabel(translate: GridTranslateFn, decimals: number | undefined): string {
  if (decimals === undefined) return formatGridMessage(translate, 'base.grid.column.format.decimalAuto');
  if (decimals === 0) return formatColumnMenuMessage(translate, 'base.grid.column.menu.decimalInteger');
  return formatColumnMenuMessage(translate, 'base.grid.column.menu.decimalPlaces', { count: decimals });
}

/**
 * 小数位的一组选项。current 不在 levels 里（数字列的“自动”或 3 位以上）时多列一项当前值并选中，
 * 让人看得出现在是什么；“自动”排在最前，更多位数排在最后，和位数的大小次序一致。
 */
function decimalItems(
  ctx: SettingsContext,
  levels: readonly (number | undefined)[],
  current: number | undefined,
  example: (decimals: number | undefined) => string
): Item[] {
  const shown = levels.includes(current)
    ? levels
    : current === undefined
      ? [undefined, ...levels]
      : [...levels, current];
  return shown.map(decimals =>
    choiceItem(
      ctx,
      `decimals-${decimals ?? 'auto'}`,
      decimalLabel(ctx.translate, decimals),
      { decimalPlaces: decimals },
      decimals === current,
      example(decimals)
    )
  );
}

export function textSettings(ctx: SettingsContext): GridColumnMenuSpecialNode[] {
  const multiline = settingsOf(ctx.column).multiline === true;
  return [
    toggleItem(
      ctx,
      'wrap',
      formatColumnMenuMessage(ctx.translate, 'base.grid.column.menu.wrapText'),
      multiline,
      { multiline: !multiline }
    ),
  ];
}

export function numberSettings(ctx: SettingsContext): GridColumnMenuSpecialNode[] {
  const settings = settingsOf(ctx.column);
  const grouping = settings.useGrouping === true;
  const abbreviate = settings.abbreviate === true;
  const example = (decimalPlaces: number | undefined) =>
    formatNumberWithColumnFormat(SAMPLE_NUMBER, { settings: { ...settings, decimalPlaces } });
  return [
    {
      kind: 'submenu',
      id: 'numberFormat',
      label: formatColumnMenuMessage(ctx.translate, 'base.grid.column.menu.numberFormat'),
      children: [
        ...decimalItems(ctx, NUMBER_MENU_DECIMALS, settings.decimalPlaces, example),
        { kind: 'separator' },
        toggleItem(
          ctx,
          'grouping',
          formatColumnMenuMessage(ctx.translate, 'base.grid.column.menu.grouping'),
          grouping,
          { useGrouping: !grouping }
        ),
        toggleItem(
          ctx,
          'abbreviate',
          formatColumnMenuMessage(ctx.translate, 'base.grid.column.menu.abbreviate'),
          abbreviate,
          { abbreviate: abbreviate ? undefined : true },
          formatNumberWithColumnFormat(
            SAMPLE_NUMBER,
            { settings: { ...settings, abbreviate: true } },
            { locale: currentUiLocale() }
          )
        ),
        { kind: 'separator' },
        editColumnItem(
          'moreFormats',
          formatColumnMenuMessage(ctx.translate, 'base.grid.column.menu.moreFormats'),
          'format'
        ),
      ],
    },
  ];
}

export function currencySettings(ctx: SettingsContext): GridColumnMenuSpecialNode[] {
  const settings = settingsOf(ctx.column);
  const currency = currencyOf(settings);
  const grouping = settings.useGrouping !== false;
  return [
    {
      kind: 'submenu',
      id: 'currency',
      label: formatColumnMenuMessage(ctx.translate, 'base.grid.column.menu.currency'),
      children: BASE_CURRENCY_CODES.map(code =>
        choiceItem(
          ctx,
          `currency-${code}`,
          currencyName(ctx.translate, code),
          { currency: code },
          code === currency,
          formatCurrency(SAMPLE_CURRENCY, { ...settings, currency: code })
        )
      ),
    },
    {
      kind: 'submenu',
      id: 'decimals',
      label: formatColumnMenuMessage(ctx.translate, 'base.grid.column.menu.decimals'),
      // 货币没设小数位时按币种习惯显示（多数 2 位，日元、韩元 0 位），那一档就是当前项。
      children: decimalItems(
        ctx,
        DISPLAY_DECIMALS,
        currencyDecimals(settings),
        decimals => formatCurrency(SAMPLE_CURRENCY, { ...settings, decimalPlaces: decimals })
      ),
    },
    // 货币千分位默认开：关掉写 false，再打开写回“没设”。
    toggleItem(
      ctx,
      'grouping',
      formatColumnMenuMessage(ctx.translate, 'base.grid.column.menu.grouping'),
      grouping,
      { useGrouping: grouping ? false : undefined }
    ),
  ];
}

export function percentSettings(ctx: SettingsContext): GridColumnMenuSpecialNode[] {
  const settings = settingsOf(ctx.column);
  return [
    {
      kind: 'submenu',
      id: 'decimals',
      label: formatColumnMenuMessage(ctx.translate, 'base.grid.column.menu.decimals'),
      // 百分比没设小数位时最多显示两位（“自动”），与编辑列对话框一样把它列成一档。
      children: decimalItems(ctx, [undefined, ...DISPLAY_DECIMALS], settings.decimalPlaces, decimals =>
        formatPercent(SAMPLE_PERCENT, { ...settings, decimalPlaces: decimals })
      ),
    },
    choiceSubmenu(ctx, {
      id: 'percentDisplay',
      title: displayAsTitle(ctx),
      values: BASE_PERCENT_DISPLAYS,
      current: settings.percentDisplay,
      label: value => formatOptionLabel(ctx, `base.grid.format.percent.${value}`),
      patch: percentDisplay => ({ percentDisplay }),
    }),
  ];
}

export function ratingSettings(ctx: SettingsContext): GridColumnMenuSpecialNode[] {
  const max = ratingMaxOf(settingsOf(ctx.column));
  const levels = Array.from(
    { length: BASE_RATING_MAX_RANGE.max - BASE_RATING_MAX_RANGE.min + 1 },
    (_, i) => BASE_RATING_MAX_RANGE.min + i
  );
  return [
    {
      kind: 'submenu',
      id: 'ratingMax',
      label: formatColumnMenuMessage(ctx.translate, 'base.grid.column.menu.ratingMax'),
      children: levels.map(level =>
        choiceItem(ctx, `ratingMax-${level}`, String(level), { ratingMax: level }, level === max)
      ),
    },
    choiceSubmenu(ctx, {
      id: 'ratingIcon',
      title: formatColumnMenuMessage(ctx.translate, 'base.grid.column.menu.ratingIcon'),
      values: BASE_RATING_ICONS,
      current: settingsOf(ctx.column).ratingIcon,
      label: value => formatOptionLabel(ctx, `base.grid.format.rating.${value}`),
      patch: ratingIcon => ({ ratingIcon }),
    }),
  ];
}

const CHOICE_DISPLAY_LABEL_KEYS = {
  symbol_text: 'base.grid.column.menu.choiceDisplaySymbolText',
  tag: 'base.grid.column.menu.choiceDisplayTag',
} as const satisfies Readonly<Record<BaseChoiceDisplay, string>>;

function editOptionsItem(ctx: SettingsContext): Item {
  return editColumnItem(
    'editOptions',
    formatColumnMenuMessage(ctx.translate, 'base.grid.column.menu.editOptions'),
    'options'
  );
}

/** 单选、多选、状态：显示方式（图形加文字 / 标签）与编辑选项。 */
export function choiceSettings(ctx: SettingsContext): GridColumnMenuSpecialNode[] {
  const current = resolveColumnChoiceDisplay(ctx.column);
  const displays: readonly BaseChoiceDisplay[] = ['symbol_text', 'tag'];
  return [
    {
      kind: 'submenu',
      id: 'choiceDisplay',
      label: formatGridMessage(ctx.translate, 'base.grid.column.menu.choiceDisplayTitle'),
      children: displays.map(display => ({
        kind: 'item',
        id: `display-${display}`,
        label: formatGridMessage(ctx.translate, CHOICE_DISPLAY_LABEL_KEYS[display]),
        command: { kind: 'display', choiceDisplay: display },
        ...(display === current ? { selected: true } : {}),
      })),
    },
    editOptionsItem(ctx),
  ];
}

function dateFormatSubmenu(ctx: SettingsContext): GridColumnMenuSpecialNode {
  const locale = currentUiLocale();
  const now = SAMPLE_MOMENT;
  const sample = (format: BaseDateFormat) =>
    format === 'relative'
      ? `${formatCalendarDayText(SAMPLE_DAY, format, { locale, now })} / ${formatCalendarDayText(SAMPLE_DAY_LATER, format, { locale, now })}`
      : formatCalendarDayText(SAMPLE_DAY, format, { locale, now });
  return choiceSubmenu(ctx, {
    id: 'dateFormat',
    title: formatColumnMenuMessage(ctx.translate, 'base.grid.column.menu.dateFormat'),
    values: BASE_DATE_FORMATS,
    current: settingsOf(ctx.column).dateFormat,
    label: value => formatOptionLabel(ctx, `base.grid.format.date.${value}`),
    patch: dateFormat => ({ dateFormat }),
    example: sample,
  });
}

export function dateSettings(ctx: SettingsContext): GridColumnMenuSpecialNode[] {
  return [dateFormatSubmenu(ctx)];
}

export function dateTimeSettings(ctx: SettingsContext): GridColumnMenuSpecialNode[] {
  const locale = currentUiLocale();
  return [
    dateFormatSubmenu(ctx),
    choiceSubmenu(ctx, {
      id: 'timeFormat',
      title: formatColumnMenuMessage(ctx.translate, 'base.grid.column.menu.timeFormat'),
      values: BASE_TIME_FORMATS,
      current: settingsOf(ctx.column).timeFormat,
      label: value => formatOptionLabel(ctx, `base.grid.format.time.${value}`),
      patch: timeFormat => ({ timeFormat }),
      // 示例只写钟点：日期格式由上一项管。
      example: timeFormat => formatClockText(SAMPLE_MOMENT, timeFormat, locale),
    }),
  ];
}

export function urlSettings(ctx: SettingsContext): GridColumnMenuSpecialNode[] {
  return [
    choiceSubmenu(ctx, {
      id: 'urlDisplay',
      title: displayAsTitle(ctx),
      values: BASE_URL_DISPLAYS,
      current: settingsOf(ctx.column).urlDisplay,
      label: value => formatOptionLabel(ctx, `base.grid.format.url.${value}`),
      patch: urlDisplay => ({ urlDisplay }),
    }),
  ];
}

export function colorSettings(ctx: SettingsContext): GridColumnMenuSpecialNode[] {
  return [
    choiceSubmenu(ctx, {
      id: 'colorDisplay',
      title: displayAsTitle(ctx),
      values: BASE_COLOR_DISPLAYS,
      current: settingsOf(ctx.column).colorDisplay,
      label: value => formatOptionLabel(ctx, `base.grid.format.color.${value}`),
      patch: colorDisplay => ({ colorDisplay }),
    }),
  ];
}

export function recurrenceSettings(ctx: SettingsContext): GridColumnMenuSpecialNode[] {
  return [
    choiceSubmenu(ctx, {
      id: 'recurrenceDisplay',
      title: displayAsTitle(ctx),
      values: BASE_RECURRENCE_DISPLAYS,
      current: settingsOf(ctx.column).recurrenceDisplay,
      label: value => formatOptionLabel(ctx, `base.grid.format.recurrence.${value}`),
      patch: recurrenceDisplay => ({ recurrenceDisplay }),
    }),
  ];
}

export function autonumberSettings(ctx: SettingsContext): GridColumnMenuSpecialNode[] {
  return [
    editColumnItem(
      'numbering',
      formatColumnMenuMessage(ctx.translate, 'base.grid.column.menu.numbering'),
      'format'
    ),
  ];
}

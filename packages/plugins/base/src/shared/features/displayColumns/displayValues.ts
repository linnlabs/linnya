import { parseSemanticNumber } from '@app/schemas';
import {
  BASE_CURRENCY_CODES,
  BASE_RATING_MAX_RANGE,
  type BaseColumnFormat,
  type BaseCurrencyCode,
} from '../../definitions/columnOperations';

/**
 * 货币、百分比、电话、邮箱、评分、自动编号、颜色七种列的取值与显示规则。
 *
 * 为什么放在 shared：后端写入校验、给 Agent 的文字、CSV 与网格格子显示、粘贴解析
 * 必须用同一套规则，否则同一个值在表格和命令行里会读成两样。
 * 这里只做纯计算，不碰存储和界面。
 */

// ---------- 货币 ----------

/**
 * 币种符号按 Intl 的英文写法（$、€、£、HK$、NT$、A$、CHF……），只改两处：
 * 人民币 Intl 写 CN¥、日元写 ¥，同一工作区里两者都用“¥”会认错，所以人民币写 ¥（默认币种，最常见）、日元写 JP¥。
 */
const CURRENCY_SYMBOL_OVERRIDES: Readonly<Partial<Record<BaseCurrencyCode, string>>> = {
  CNY: '¥',
  JPY: 'JP¥',
};
export const DEFAULT_CURRENCY: BaseCurrencyCode = 'CNY';

const currencyFormats = new Map<BaseCurrencyCode, Intl.NumberFormat>();
function currencyFormat(code: BaseCurrencyCode): Intl.NumberFormat {
  let format = currencyFormats.get(code);
  if (!format) {
    format = new Intl.NumberFormat('en-US', { style: 'currency', currency: code });
    currencyFormats.set(code, format);
  }
  return format;
}

/** Intl 给这一币种的符号；人民币、日元见 CURRENCY_SYMBOL_OVERRIDES。 */
function intlCurrencySymbol(code: BaseCurrencyCode): string {
  return currencyFormat(code).formatToParts(1).find(part => part.type === 'currency')?.value ?? code;
}

export function currencySymbol(code: BaseCurrencyCode): string {
  return CURRENCY_SYMBOL_OVERRIDES[code] ?? intlCurrencySymbol(code);
}

/** 没设小数位时按币种的习惯：日元、韩元 0 位，其余 2 位（Intl 的货币规则）。 */
export function currencyDefaultDecimals(code: BaseCurrencyCode): number {
  return currencyFormat(code).resolvedOptions().maximumFractionDigits ?? 2;
}

export function currencyOf(settings?: BaseColumnFormat): BaseCurrencyCode {
  return settings?.currency ?? DEFAULT_CURRENCY;
}

export function currencyDecimals(settings?: BaseColumnFormat): number {
  return settings?.decimalPlaces ?? currencyDefaultDecimals(currencyOf(settings));
}

/**
 * `¥1,234.50`，负数 `-¥12.00`：符号放在币种前面，读起来和记账习惯一致。字母符号与数字之间按 Intl 留空格（`CHF 1,234.50`）。
 * 千分位默认开（useGrouping 省略即分组），列设置可以关。
 */
export function formatCurrency(value: number, settings?: BaseColumnFormat): string {
  const code = currencyOf(settings);
  const decimals = currencyDecimals(settings);
  const parts = new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: code,
    useGrouping: settings?.useGrouping ?? true,
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).formatToParts(Math.abs(value));
  const text = parts.map(part => (part.type === 'currency' ? currencySymbol(code) : part.value)).join('');
  // 舍入后为零的负数（例如 -0.001）不带负号，免得出现“-¥0.00”。
  const negative = value < 0 && /[1-9]/u.test(parts.filter(part => part.type !== 'currency').map(part => part.value).join(''));
  return `${negative ? '-' : ''}${text}`;
}

/**
 * 给 Agent 的文字：数字加币种代码，例如 `1234.50 CNY`。
 * 至少保留列设置的小数位，但不舍掉存储里更细的位数，Agent 读到的就是实际存的值。
 */
export function currencyAgentText(value: number, settings?: BaseColumnFormat): string {
  const text = new Intl.NumberFormat('en-US', {
    useGrouping: false,
    minimumFractionDigits: currencyDecimals(settings),
    maximumFractionDigits: 20,
  }).format(value);
  return `${text} ${currencyOf(settings)}`;
}

const CURRENCY_MARKS = new RegExp(
  [
    ...new Set([
      ...BASE_CURRENCY_CODES.map(currencySymbol),
      ...BASE_CURRENCY_CODES.map(intlCurrencySymbol),
    ]),
  ]
    // SGD、CHF 这类 Intl 直接写代码的，代码已在后面统一列出。
    .filter(symbol => !BASE_CURRENCY_CODES.some(code => code === symbol))
    .sort((a, b) => b.length - a.length)
    .map(symbol => symbol.replace(/\$/gu, '\\$'))
    .concat(['￥', '元', '円', 'RMB', ...BASE_CURRENCY_CODES])
    .join('|'),
  'giu'
);

/**
 * 认 `¥1,234.50`、`1234.5元`、`-¥12`、`1234.50 CNY` 这类写法。
 * 不核对写的币种是否与列一致：一列一种币种，写进来的数按本列币种解释，不做换算。
 */
export function parseCurrencyText(raw: string): number | undefined {
  const text = raw.replace(CURRENCY_MARKS, '').trim();
  return text ? parseSemanticNumber(text) : undefined;
}

// ---------- 百分比 ----------

/** 存小数，25% 存 0.25。乘除 100 会带出二进制尾数（14.3/100），按 15 位有效数字收回。 */
export function fractionFromPercent(percent: number): number {
  return Number((percent / 100).toPrecision(15));
}
export function percentFromFraction(fraction: number): number {
  return Number((fraction * 100).toPrecision(15));
}

/** 末尾带半角或全角百分号。 */
export function hasPercentMark(raw: string): boolean {
  return /[%％]$/u.test(raw.trim());
}

/**
 * 带 `%` 的一律按百分数。不带的怎么理解由调用方决定：
 * 格子里输入和粘贴 25 是 25%；命令行写入里 0.25 按存储的小数理解；
 * CSV 导入遇到不带 % 的数不猜，由人或 Agent 逐列选（`percentPlain`）。
 */
export function parsePercentText(raw: string, plain: 'percent' | 'fraction'): number | undefined {
  const text = raw.trim();
  const marked = hasPercentMark(text);
  const number = parseSemanticNumber(marked ? text.slice(0, -1).trim() : text);
  if (number === undefined) return undefined;
  return marked || plain === 'percent' ? fractionFromPercent(number) : number;
}

/** 小数位按列设置；没设时最多两位，避免 1/3 这类值拖出一长串。 */
export function formatPercent(value: number, settings?: BaseColumnFormat): string {
  const decimals = settings?.decimalPlaces;
  const text = new Intl.NumberFormat('en-US', {
    useGrouping: false,
    ...(decimals === undefined
      ? { maximumFractionDigits: 2 }
      : { minimumFractionDigits: decimals, maximumFractionDigits: decimals }),
  }).format(percentFromFraction(value));
  return `${text}%`;
}

/** 给 Agent 的文字不按列的小数位舍入，`12.345%` 就是存储里的 0.12345。 */
export function percentAgentText(value: number): string {
  return `${percentFromFraction(value)}%`;
}

// ---------- 评分 ----------

export function ratingMaxOf(settings?: BaseColumnFormat): number {
  return settings?.ratingMax ?? BASE_RATING_MAX_RANGE.default;
}

/** 0 是“评了零分”，和空（没评）不同，所以 0 也合法。 */
export function isRatingValue(value: number, settings?: BaseColumnFormat): boolean {
  return Number.isInteger(value) && value >= 0 && value <= ratingMaxOf(settings);
}

/** 认 `4` 和 `4/5`；斜杠后的上限只是写法，取值仍按本列上限校验。 */
export function parseRatingText(raw: string): number | undefined {
  const match = /^\s*(\d+)\s*(?:\/\s*\d+\s*)?$/u.exec(raw);
  return match ? Number(match[1]) : undefined;
}

export function ratingAgentText(value: number, settings?: BaseColumnFormat): string {
  return `${value}/${ratingMaxOf(settings)}`;
}

// ---------- 自动编号 ----------

/** `HT-0012`：前缀加补零的号码。号码超过位数时原样显示，不截断。 */
export function formatAutonumber(value: number, settings?: BaseColumnFormat): string {
  return `${settings?.prefix ?? ''}${String(value).padStart(settings?.digits ?? 0, '0')}`;
}

// ---------- 电话、邮箱 ----------

/** 各地写法不同，电话只去掉首尾空格，不校验格式。 */
export function normalizePhone(raw: string): string {
  return raw.trim();
}

const EMAIL = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/u;
/** 要有 @ 和带点的域名；更严格的规则会拒掉真实存在的地址，交给发信时再验。 */
export function isEmailText(text: string): boolean {
  return EMAIL.test(text);
}

// ---------- 颜色 ----------

function hexColor(token: string): string | undefined {
  const match = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/iu.exec(token);
  if (!match) return undefined;
  const hex =
    match[1].length === 3
      ? [...match[1]].map(digit => digit + digit).join('')
      : match[1];
  return `#${hex.toUpperCase()}`;
}

function rgbColor(body: string): string | undefined {
  const parts = body.split(/[\s,，]+/u).filter(Boolean);
  if (parts.length !== 3 || parts.some(part => !/^\d{1,3}$/u.test(part))) return undefined;
  const channels = parts.map(Number);
  if (channels.some(channel => channel > 255)) return undefined;
  return `#${channels.map(channel => channel.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
}

/**
 * 认 `#RGB`、`#RRGGBB`、`rgb(…)`，带不带 # 都行，统一成六位大写。
 * 带透明度的写法（rgba、八位十六进制）整格拒绝：存下来会被其他入口当成不透明色。
 * 一格可以有几种颜色，有先后；任何一项认不出就整格不收，不悄悄丢掉其中一项。
 */
export function parseColorList(raw: string | readonly string[]): readonly string[] | undefined {
  const tokens = typeof raw === 'string' ? [raw] : raw;
  const colors: string[] = [];
  for (const token of tokens) {
    for (const match of token.matchAll(/rgb\s*\(([^)]*)\)|[^,，、;；\s]+/giu)) {
      const color = match[1] === undefined ? hexColor(match[0]) : rgbColor(match[1]);
      if (!color) return undefined;
      colors.push(color);
    }
  }
  return colors;
}

/** 存储和给 Agent 的写法相同：逗号分开的规范色值。 */
export function joinColors(colors: readonly string[]): string {
  return colors.join(', ');
}

/** 读存储里的颜色文字。认不出的旧文字（例如从文字列改型过来的）原样作为一项显示。 */
export function splitStoredColors(text: string): readonly string[] {
  return parseColorList(text) ?? [text];
}

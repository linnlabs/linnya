import type { BaseDateFormat, BaseTimeFormat } from '../../definitions/columnOperations';

/**
 * 日期、日期时间列按列格式显示与读回。
 *
 * 只改显示：存储仍是 `YYYY-MM-DD`（日期）或带时区偏移的时刻（日期时间），筛选、排序、命令行读出都不经过这里。
 * 复制出去的文字要能原样粘回同一列：长格式总带年份；美式、欧式按本列自己的格式读回，
 * 别的列看到 `12/14/2026` 不猜是哪种；相对日期复制时改用长格式（“今天”过了今天就不是原值）。
 *
 * 界面语言只分中文和其他（按英文），与 `@app/schemas` 的历史时间写法一致。
 */

export interface DateDisplayOptions {
  /** 界面语言，如 `zh-CN`、`en-US`。 */
  readonly locale: string;
  /** 相对日期的“今天”。每次显示时取当前时间，不跨天缓存；测试传固定值。 */
  readonly now?: Date;
}

interface CalendarDay {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

interface RelativeWords {
  readonly today: string;
  readonly tomorrow: string;
  readonly yesterday: string;
  readonly daysLater: (count: number) => string;
  readonly daysAgo: (count: number) => string;
}

const ZH_RELATIVE: RelativeWords = {
  today: '今天',
  tomorrow: '明天',
  yesterday: '昨天',
  daysLater: count => `${count} 天后`,
  daysAgo: count => `${count} 天前`,
};

const EN_RELATIVE: RelativeWords = {
  today: 'Today',
  tomorrow: 'Tomorrow',
  yesterday: 'Yesterday',
  daysLater: count => `In ${count} days`,
  daysAgo: count => `${count} days ago`,
};

const EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** 相对日期只写 7 天以内（含第 7 天）；再远用长格式，“23 天后”不如直接看日子。 */
const RELATIVE_DAY_LIMIT = 7;
const DAY_MS = 86_400_000;

function isChinese(locale: string): boolean {
  return locale.toLowerCase().startsWith('zh');
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function validDay(year: number, month: number, day: number): CalendarDay | null {
  if (month < 1 || month > 12 || day < 1) return null;
  // Date.UTC 会把 2 月 30 日滚到 3 月，滚了就不是合法日期。
  const probe = new Date(Date.UTC(year, month - 1, day));
  return probe.getUTCMonth() === month - 1 && probe.getUTCDate() === day ? { year, month, day } : null;
}

function readCalendarDay(value: string): CalendarDay | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(value);
  return match ? validDay(Number(match[1]), Number(match[2]), Number(match[3])) : null;
}

function isoDay({ year, month, day }: CalendarDay): string {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

function longDay({ year, month, day }: CalendarDay, locale: string): string {
  return isChinese(locale) ? `${year}年${month}月${day}日` : `${EN_MONTHS[month - 1]} ${day}, ${year}`;
}

/** 两个日历日相差几天，按日历日算，不受夏令时一天 23/25 小时影响。 */
function daysBetween(from: CalendarDay, to: CalendarDay): number {
  return Math.round(
    (Date.UTC(to.year, to.month - 1, to.day) - Date.UTC(from.year, from.month - 1, from.day)) / DAY_MS
  );
}

function relativeDay(target: CalendarDay, options: DateDisplayOptions): string {
  const now = options.now ?? new Date();
  const today = { year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() };
  const diff = daysBetween(today, target);
  if (Math.abs(diff) > RELATIVE_DAY_LIMIT) return longDay(target, options.locale);
  const words = isChinese(options.locale) ? ZH_RELATIVE : EN_RELATIVE;
  if (diff === 0) return words.today;
  if (diff === 1) return words.tomorrow;
  if (diff === -1) return words.yesterday;
  return diff > 0 ? words.daysLater(diff) : words.daysAgo(-diff);
}

function formatDay(day: CalendarDay, format: BaseDateFormat, options: DateDisplayOptions): string {
  switch (format) {
    case 'standard':
      return isoDay(day);
    case 'slash':
      return `${day.year}/${pad2(day.month)}/${pad2(day.day)}`;
    case 'long':
      return longDay(day, options.locale);
    case 'us':
      return `${pad2(day.month)}/${pad2(day.day)}/${day.year}`;
    case 'eu':
      return `${pad2(day.day)}/${pad2(day.month)}/${day.year}`;
    case 'relative':
      return relativeDay(day, options);
  }
}

/** 复制用的格式：相对日期换成长格式，其余照显示。 */
function copyFormat(format: BaseDateFormat): BaseDateFormat {
  return format === 'relative' ? 'long' : format;
}

/** `YYYY-MM-DD` 按列的日期格式显示；不是合法日历日的旧值原样显示。 */
export function formatCalendarDayText(
  value: string,
  format: BaseDateFormat | undefined,
  options: DateDisplayOptions
): string {
  const day = readCalendarDay(value);
  return day ? formatDay(day, format ?? 'standard', options) : value;
}

export function formatCalendarDayCopyText(
  value: string,
  format: BaseDateFormat | undefined,
  options: DateDisplayOptions
): string {
  return formatCalendarDayText(value, copyFormat(format ?? 'standard'), options);
}

/** 钟点部分：24 小时 14:30，12 小时 下午 2:30 / 2:30 PM。 */
export function formatClockText(date: Date, format: BaseTimeFormat, locale: string): string {
  const minute = pad2(date.getMinutes());
  if (format === '24h') return `${pad2(date.getHours())}:${minute}`;
  const hour = date.getHours() % 12 || 12;
  const afternoon = date.getHours() >= 12;
  return isChinese(locale)
    ? `${afternoon ? '下午' : '上午'} ${hour}:${minute}`
    : `${hour}:${minute} ${afternoon ? 'PM' : 'AM'}`;
}

function formatInstant(
  millis: number,
  dateFormat: BaseDateFormat,
  timeFormat: BaseTimeFormat,
  options: DateDisplayOptions
): string {
  const local = new Date(millis);
  const day = { year: local.getFullYear(), month: local.getMonth() + 1, day: local.getDate() };
  return `${formatDay(day, dateFormat, options)} ${formatClockText(local, timeFormat, options.locale)}`;
}

export interface DateTimeFormatSettings {
  readonly dateFormat?: BaseDateFormat;
  readonly timeFormat?: BaseTimeFormat;
}

/** 本地时间显示时刻（毫秒）；调用方负责把存储的 ISO 时刻转成毫秒。 */
export function formatInstantText(
  millis: number,
  settings: DateTimeFormatSettings | undefined,
  options: DateDisplayOptions
): string {
  return formatInstant(millis, settings?.dateFormat ?? 'standard', settings?.timeFormat ?? '24h', options);
}

export function formatInstantCopyText(
  millis: number,
  settings: DateTimeFormatSettings | undefined,
  options: DateDisplayOptions
): string {
  return formatInstant(
    millis,
    copyFormat(settings?.dateFormat ?? 'standard'),
    settings?.timeFormat ?? '24h',
    options
  );
}

const EN_MONTH_INDEX = new Map(EN_MONTHS.map((name, index) => [name.toLowerCase(), index + 1]));

/**
 * 认本列格式写出的日期文字，返回 `YYYY-MM-DD`；认不出返回 null，由调用方按通用规则
 * （`YYYY-MM-DD`、`YYYY/MM/DD`、`YYYY年M月D日` 等）继续解析。
 * 只有美式、欧式和英文长格式需要在这里认：其余格式写出的文字通用规则本来就认。
 */
export function readFormattedCalendarDay(text: string, format: BaseDateFormat | undefined): string | null {
  const trimmed = text.trim();
  const numeric = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u.exec(trimmed);
  if (numeric && (format === 'us' || format === 'eu')) {
    const [first, second, year] = [Number(numeric[1]), Number(numeric[2]), Number(numeric[3])];
    const day = format === 'us' ? validDay(year, first, second) : validDay(year, second, first);
    return day ? isoDay(day) : null;
  }
  // 英文长格式与界面语言无关地认：中文界面复制出去、英文界面粘回来也能读。
  const english = /^([A-Za-z]{3})\s+(\d{1,2}),\s*(\d{4})$/u.exec(trimmed);
  if (english) {
    const month = EN_MONTH_INDEX.get(english[1].toLowerCase());
    const day = month ? validDay(Number(english[3]), month, Number(english[2])) : null;
    return day ? isoDay(day) : null;
  }
  return null;
}

/**
 * 认本列格式写出的日期时间文字，返回 `YYYY-MM-DD HH:mm`（本地时间）交给通用解析；认不出返回 null。
 * 钟点认 24 小时与 12 小时两种写法（上午/下午在前，AM/PM 在后）。
 */
export function readFormattedDateTime(text: string, format: BaseDateFormat | undefined): string | null {
  const match = /^(.*?)\s*(上午|下午)?\s*(\d{1,2}):(\d{2})\s*([AaPp][Mm])?$/u.exec(text.trim());
  if (!match) return null;
  const [, datePart, zhPeriod, rawHour, minute, enPeriod] = match;
  const day = readFormattedCalendarDay(datePart, format) ?? readChineseOrIsoDay(datePart);
  if (!day) return null;
  let hour = Number(rawHour);
  const period = zhPeriod ?? enPeriod?.toUpperCase();
  if (period) {
    if (hour < 1 || hour > 12) return null;
    const afternoon = period === '下午' || period === 'PM';
    hour = (hour % 12) + (afternoon ? 12 : 0);
  }
  return `${day} ${pad2(hour)}:${minute}`;
}

/** 12 小时写法的日期部分可能是标准、斜杠或中文长格式，统一成 `YYYY-MM-DD`。 */
function readChineseOrIsoDay(text: string): string | null {
  const match = /^(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})日?$/u.exec(text.trim());
  const day = match ? validDay(Number(match[1]), Number(match[2]), Number(match[3])) : null;
  return day ? isoDay(day) : null;
}

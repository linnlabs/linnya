// 分组只允许出现在整数部分，首组一至三位，之后用同一种分隔符每三位一组。
const DECIMAL =
  /^[-+]?(?:(?:\d+|\d{1,3}([,， \u00a0\u202f])\d{3}(?:\1\d{3})*)(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/i;

/** 用不含末尾零的有效数字与十次幂比较数值，忽略正号、小数末尾零等显示差异。 */
function decimalMagnitude(text: string): string {
  const [mantissa, exponent = '0'] = text.replace(/^[-+]/, '').toLowerCase().split('e');
  const [integer, fraction = ''] = mantissa.split('.');
  const digits = (integer + fraction).replace(/^0+/, '');
  if (!digits) return '0';
  const significant = digits.replace(/0+$/, '');
  const power = Number(exponent) - fraction.length + digits.length - significant.length;
  return `${significant}e${power}`;
}

/** 以入库后实际读回的十进制值为准，避免相邻编号或长小数在预览中悄悄变成同一个值。 */
export function parseSemanticNumber(text: string): number | undefined {
  const match = DECIMAL.exec(text);
  if (!match) return undefined;
  const decimal = match[1] ? text.split(match[1]).join('') : text;
  const value = Number(decimal);
  if (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value)))
    return undefined;
  return decimalMagnitude(decimal) === decimalMagnitude(String(value)) ? value : undefined;
}

/** JS 会把 2 月 30 日进位；必须先验证日历日，写入和查询才能解释为同一个时刻。 */
export function isSemanticCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const day = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(day.getTime()) && day.toISOString().startsWith(value);
}

/** 时区是明确的数值偏移。保留原串，比较用毫秒，避免 SQLite 日期函数对偏移范围的额外限制。 */
export function semanticInstantMillis(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const match =
    /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(
      value
    );
  if (!match || !isSemanticCalendarDate(match[1])) return null;
  return Date.parse(value);
}

const TRUE_WORDS = new Set(['是', 'true', 'yes', 'y', '1', '✓', '√']);
const FALSE_WORDS = new Set(['否', 'false', 'no', 'n', '0', '✗', '×']);
const DATE = /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?$/;

export function parseSemanticCalendarDay(text: string): string | null {
  const match = DATE.exec(text);
  if (!match) return null;
  const date = `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}`;
  return isSemanticCalendarDate(date) ? date : null;
}

export function parseSemanticCheckbox(text: string): boolean | undefined {
  const word = text.toLowerCase();
  if (TRUE_WORDS.has(word)) return true;
  if (FALSE_WORDS.has(word)) return false;
  return undefined;
}

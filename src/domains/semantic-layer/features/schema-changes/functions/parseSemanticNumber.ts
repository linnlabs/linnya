// 分组只允许出现在整数部分，首组一至三位，之后用同一种分隔符每三位一组。
const DECIMAL = /^[-+]?(?:(?:\d+|\d{1,3}([,， \u00a0\u202f])\d{3}(?:\1\d{3})*)(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/i;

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
  const decimal = match[1] ? text.replaceAll(match[1], '') : text;
  const value = Number(decimal);
  if (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value))) return undefined;
  return decimalMagnitude(decimal) === decimalMagnitude(String(value)) ? value : undefined;
}

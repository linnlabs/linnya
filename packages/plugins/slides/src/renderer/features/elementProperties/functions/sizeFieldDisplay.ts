/**
 * 尺寸框显示到 0.01 英寸。可见尺寸由选区多边形顶点差算出，会带浮点误差（2.7 算成 2.6999999999999997）；
 * 原样放进输入框会显示一串小数。只取整显示值，提交时仍以未取整的实际尺寸为基准换算比例。
 */
export function roundSizeForDisplay(inches: number): number {
  return Math.round(inches * 100) / 100;
}

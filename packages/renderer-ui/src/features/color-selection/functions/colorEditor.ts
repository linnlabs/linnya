import { hsvToRgb, parseColor, rgbToHsv, toHex, type Hsv } from '@linnya/color-core';
import { clamp } from '@linnya/foundation';

const PLANE_STEP = 0.01;
const PLANE_LARGE_STEP = 0.1;

/** 色号输入只接受六位 HEX，可省略 #；三位、八位写法不猜。 */
export function normalizeHexColor(value: string): string | null {
  const hex = value.trim().replace(/^#/, '');
  return /^[0-9a-f]{6}$/i.test(hex) ? `#${hex.toUpperCase()}` : null;
}

export function readHexHsv(hex: string): Hsv {
  const parsed = parseColor(hex);
  return parsed ? rgbToHsv(parsed.channels) : { h: 0, s: 0, v: 0 };
}

export function formatHsvHex(value: Hsv): string {
  return toHex(hsvToRgb(value)).toUpperCase();
}

function clampUnit(value: number): number {
  return clamp(value, 0, 1);
}

/** 取色区里的指针位置换成饱和度与明度；拖出边界时停在边上。 */
export function colorPlaneValue(
  x: number, y: number, width: number, height: number,
): Pick<Hsv, 's' | 'v'> {
  return { s: clampUnit(x / width), v: 1 - clampUnit(y / height) };
}

/** 取色区的键盘微调：左右改饱和度，上下改明度，按住 Shift 走大步。不是方向键时返回 null。 */
export function moveColorPlane(value: Hsv, key: string, large: boolean): Hsv | null {
  const step = large ? PLANE_LARGE_STEP : PLANE_STEP;
  switch (key) {
    case 'ArrowLeft':
      return { ...value, s: clampUnit(value.s - step) };
    case 'ArrowRight':
      return { ...value, s: clampUnit(value.s + step) };
    case 'ArrowUp':
      return { ...value, v: clampUnit(value.v + step) };
    case 'ArrowDown':
      return { ...value, v: clampUnit(value.v - step) };
    default:
      return null;
  }
}

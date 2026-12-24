import type { Hsv, RgbChannels } from '../definitions/color.js'
import { normalizeHue } from './hue.js'

/** sRGB 通道换成 HSV。灰色没有色相，返回 0；要保留用户刚选的色相，由调用方自己记住坐标。 */
export function rgbToHsv([red, green, blue]: RgbChannels): Hsv {
  const max = Math.max(red, green, blue)
  const delta = max - Math.min(red, green, blue)
  const sector = delta === 0 ? 0
    : max === red ? (green - blue) / delta
      : max === green ? (blue - red) / delta + 2 : (red - green) / delta + 4
  return { h: normalizeHue(sector * 60), s: max === 0 ? 0 : delta / max, v: max / 255 }
}

export function hsvToRgb({ h, s, v }: Hsv): RgbChannels {
  const channel = (offset: number): number => {
    const k = (offset + h / 60) % 6
    return v * (1 - s * Math.max(0, Math.min(k, 4 - k, 1))) * 255
  }
  return [channel(5), channel(3), channel(1)]
}

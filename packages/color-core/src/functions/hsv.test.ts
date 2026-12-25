import { describe, expect, it } from 'vitest'
import { hsvToRgb, parseColor, rgbToHsv, toHex } from '../index.js'

describe('HSV 换算', () => {
  it('常见颜色往返不变，包括灰阶与色相交界', () => {
    for (const hex of ['#000000', '#ffffff', '#808080', '#ff0000', '#00ff00', '#0000ff', '#ff00ff', '#123abc']) {
      const parsed = parseColor(hex)
      expect(parsed && toHex(hsvToRgb(rgbToHsv(parsed.channels)))).toBe(hex)
    }
  })

  it('按色相、饱和度、明度得到标准色', () => {
    expect(toHex(hsvToRgb({ h: 120, s: 1, v: 1 }))).toBe('#00ff00')
    expect(rgbToHsv([128, 0, 64])).toEqual({ h: 330, s: 1, v: 128 / 255 })
  })
})

import { expect, it } from 'vitest';
import { canvasFitText } from '../canvasFitText';
import {
  canvasLineLabelLegible,
  canvasLineLabelScale,
  CANVAS_LINE_LABEL_MIN_ZOOM,
} from '../canvasLineLabelFit';

it('长中文/emoji标签在显示上限内省略且不拆开完整字形组，原始全文不改变', () => {
  const original = '😀中文'.repeat(300), measure = (text: string) => Array.from(text).length * 12;
  const fitted = canvasFitText(original, measure);
  expect(measure(fitted)).toBeLessThanOrEqual(200); expect(fitted.endsWith('…')).toBe(true);
  expect(fitted.isWellFormed()).toBe(true); expect(original).toBe('😀中文'.repeat(300));
  expect(canvasFitText('短标签😀', measure)).toBe('短标签😀');
});

it('身份牌与线标签的宽度裁切不会留下半个ZWJ家庭、旗帜或失去音标的字母', () => {
  const measure = (text: string) => Array.from(text).length;
  expect(canvasFitText('👨‍👩‍👧‍👦后文', measure, 5)).toBe('…');
  expect(canvasFitText('🇨🇳后文', measure, 2)).toBe('…');
  expect(canvasFitText('e\u0301后文', measure, 2)).toBe('…');
  expect(canvasFitText('👨‍👩‍👧‍👦🇨🇳后文', measure, 10)).toBe('👨‍👩‍👧‍👦🇨🇳…');
});

it('连线标签大小：放大时保持屏幕固定大小，缩小时随画面同比例缩小，进入概览后不画', () => {
  expect(canvasLineLabelScale(2)).toBe(1);
  expect(canvasLineLabelScale(1)).toBe(1);
  expect(canvasLineLabelScale(0.5)).toBe(0.5);
  expect(canvasLineLabelScale(CANVAS_LINE_LABEL_MIN_ZOOM)).toBe(CANVAS_LINE_LABEL_MIN_ZOOM);
  expect(canvasLineLabelScale(0.29)).toBe(0);
  expect(canvasLineLabelScale(0.1)).toBe(0);
});

it('标签字号缩到 9px 以下或不再画出时算读不清', () => {
  expect(canvasLineLabelLegible(1)).toBe(true);
  expect(canvasLineLabelLegible(0.75)).toBe(true);
  expect(canvasLineLabelLegible(0.7)).toBe(false);
  expect(canvasLineLabelLegible(0.2)).toBe(false);
});

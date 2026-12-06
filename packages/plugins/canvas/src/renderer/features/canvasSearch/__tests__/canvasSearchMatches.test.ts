import { expect, it } from 'vitest';
import { splitCanvasSearchMatches } from '../functions/splitCanvasSearchMatches';

it('命中的词单独成段，前后文字保持原样，重复命中逐个标出', () => {
  expect(splitCanvasSearchMatches('充电站成本与充电桩报价', '充电')).toEqual([
    { text: '充电', match: true },
    { text: '站成本与', match: false },
    { text: '充电', match: true },
    { text: '桩报价', match: false },
  ]);
});

it('忽略大小写并去掉查询首尾空白，标出的仍是原文的大小写', () => {
  expect(splitCanvasSearchMatches('See the README first', '  readme ')).toEqual([
    { text: 'See the ', match: false },
    { text: 'README', match: true },
    { text: ' first', match: false },
  ]);
});

it('没有查询或没有命中时整段不标', () => {
  expect(splitCanvasSearchMatches('访谈纪要', '  ')).toEqual([{ text: '访谈纪要', match: false }]);
  expect(splitCanvasSearchMatches('访谈纪要', '报价')).toEqual([{ text: '访谈纪要', match: false }]);
  expect(splitCanvasSearchMatches('', '报价')).toEqual([]);
});

it('转小写后长度变化的文字不标位置，避免标错', () => {
  expect(splitCanvasSearchMatches('İstanbul 报价', '报价')).toEqual([
    { text: 'İstanbul 报价', match: false },
  ]);
});

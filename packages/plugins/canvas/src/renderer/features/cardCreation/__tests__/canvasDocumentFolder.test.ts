import { expect, it } from 'vitest';
import { canvasDocumentFolder } from '../functions/canvasDocumentFolder';

it('文档选择器只显示所在文件夹：去掉内部定位前缀与文件名，多级文件夹逐级列出', () => {
  expect(canvasDocumentFolder('workspace:/资料/访谈纪要.md')).toBe('资料');
  expect(canvasDocumentFolder('workspace:/调研/东南亚/市场调研.md')).toBe('调研 / 东南亚');
});

it('根目录下的文档没有文件夹可显示', () => {
  expect(canvasDocumentFolder('workspace:/结论.md')).toBe('');
  expect(canvasDocumentFolder('结论.md')).toBe('');
});

it('没有定位前缀的相对路径同样只留文件夹', () => {
  expect(canvasDocumentFolder('资料/访谈纪要.md')).toBe('资料');
});

// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { readCanvasShortcut } from '../functions/readCanvasShortcut';

it('编辑中⌘/Ctrl+Enter与Escape一样结束编辑；单独的Enter留给正文，组字时不触发', () => {
  expect(
    readCanvasShortcut(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true }), true)
  ).toBe('escape');
  expect(
    readCanvasShortcut(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true }), true)
  ).toBe('escape');
  expect(readCanvasShortcut(new KeyboardEvent('keydown', { key: 'Enter' }), true)).toBeNull();
  expect(
    readCanvasShortcut(
      new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, isComposing: true }),
      true
    )
  ).toBeNull();
  expect(readCanvasShortcut(new KeyboardEvent('keydown', { key: 'Escape' }), true)).toBe('escape');
});

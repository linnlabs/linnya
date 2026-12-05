// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { canvasTextEntryFocused } from '../canvasTextEntryFocused';

afterEach(() => {
  document.body.replaceChildren();
});

function focused(build: () => HTMLElement): boolean {
  const element = build();
  document.body.append(element);
  element.focus();
  expect(document.activeElement).toBe(element);
  return canvasTextEntryFocused();
}

it('焦点在输入框、多行框或可编辑区域时算正在输入', () => {
  expect(focused(() => document.createElement('input'))).toBe(true);
  expect(focused(() => document.createElement('textarea'))).toBe(true);
  // jsdom 不计算 isContentEditable，这里直接给出浏览器对可编辑区域的回答。
  const editable = document.createElement('div');
  Object.defineProperty(editable, 'isContentEditable', { value: true });
  expect(canvasTextEntryFocused({ activeElement: editable })).toBe(true);
});

it('焦点在按钮、画布或页面本身时不算', () => {
  expect(focused(() => document.createElement('button'))).toBe(false);
  expect(
    focused(() => {
      const canvas = document.createElement('canvas');
      canvas.tabIndex = 0;
      return canvas;
    })
  ).toBe(false);
  expect(canvasTextEntryFocused({ activeElement: document.body })).toBe(false);
  expect(canvasTextEntryFocused({ activeElement: null })).toBe(false);
});

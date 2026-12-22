// @vitest-environment jsdom
import { createPinia } from 'pinia';
import { createApp, h, nextTick } from 'vue';
import { afterEach, expect, it, vi } from 'vitest';
import TableSizeSelector from './TableSizeSelector.vue';

let unmount = () => {};
afterEach(() => unmount());

async function open() {
  const confirm = vi.fn();
  const host = document.createElement('div');
  document.body.append(host);
  const app = createApp({ render: () => h(TableSizeSelector, { onConfirm: confirm }) });
  app.use(createPinia());
  app.mount(host);
  unmount = () => { app.unmount(); host.remove(); };
  await nextTick();
  const cell = (row: number, column: number): Element => {
    const found = host.querySelectorAll('.grid-row')[row - 1]?.querySelectorAll('.grid-cell')[column - 1];
    if (!found) throw new Error('没有这一格');
    return found;
  };
  const pressEnter = () => host.querySelector('.table-size-selector')
    ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  return { confirm, cell, pressEnter };
}

it('面板开在停着的鼠标下面时回车插入默认尺寸，鼠标真的移动后才跟着鼠标', async () => {
  const { confirm, cell, pressEnter } = await open();
  // 指针没动时浏览器只补发 mouseenter，不补 mousemove。
  cell(6, 5).dispatchEvent(new MouseEvent('mouseenter'));
  pressEnter();
  expect(confirm).toHaveBeenLastCalledWith({ rows: 3, cols: 3, withHeaderRow: true });
  cell(6, 5).dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
  pressEnter();
  expect(confirm).toHaveBeenLastCalledWith({ rows: 6, cols: 5, withHeaderRow: true });
});

it('没移动鼠标就点击时，插入点中的那一格的尺寸', async () => {
  const { confirm, cell } = await open();
  cell(2, 4).dispatchEvent(new MouseEvent('click', { bubbles: true }));
  expect(confirm).toHaveBeenCalledWith({ rows: 2, cols: 4, withHeaderRow: true });
});

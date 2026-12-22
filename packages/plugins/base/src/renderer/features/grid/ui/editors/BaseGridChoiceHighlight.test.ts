// @vitest-environment jsdom
import { createApp, h, nextTick } from 'vue';
import { expect, it, vi } from 'vitest';
import type { GridEditSession } from '../../functions/cellEditors';
import BaseGridChoiceAndDateEditor from './BaseGridChoiceAndDateEditor.vue';

const session: GridEditSession = {
  rowId: 'r1',
  columnId: 'c_kind',
  columnType: 'select',
  column: {
    id: 'c_kind',
    label: '类型',
    type: 'select',
    width: 160,
    options: [
      { id: 'o1', name: '访谈', color: 'blue' },
      { id: 'o2', name: '报告', color: 'green' },
      { id: 'o3', name: '数据', color: 'red' },
    ],
  },
  interactionMode: 'popover',
  rowIndex: 0,
  initialValue: null,
  expectedVersion: 1,
  draft: '',
  draftValue: null,
  filterQuery: '',
  errorMessage: null,
  conflict: null,
  submitting: false,
  replaceOnEntry: false,
};

it('选项列表开在停着的鼠标下面时回车仍选第一项，鼠标真的移动后才跟着鼠标选', async () => {
  const commitValue = vi.fn();
  const host = document.createElement('div');
  document.body.append(host);
  const app = createApp({
    render: () => h(BaseGridChoiceAndDateEditor, { session, onCommitValue: commitValue }),
  });
  app.mount(host);
  await nextTick();
  const report = host.querySelector('[data-option-id="o2"]');
  const search = host.querySelector('[data-choice-search] input, input[data-choice-search]');
  if (!report || !search) throw new Error('选项列表没有渲染');
  const pressEnter = () =>
    search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));

  // 指针没动时浏览器只补发 mouseenter，不补 mousemove。
  report.dispatchEvent(new MouseEvent('mouseenter'));
  await nextTick();
  pressEnter();
  expect(commitValue).toHaveBeenLastCalledWith('o1', 'enter');

  report.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
  await nextTick();
  pressEnter();
  expect(commitValue).toHaveBeenLastCalledWith('o2', 'enter');
  app.unmount();
  host.remove();
});

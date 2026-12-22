// @vitest-environment jsdom
import { createApp, h, nextTick, shallowRef } from 'vue';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { GridEditSession } from '../../functions/cellEditors';
import type { BaseGridTableSource } from '../../definitions/gridTypes';
import BaseGridChoiceAndDateEditor from './BaseGridChoiceAndDateEditor.vue';
import BaseGridStructuredEditor from './BaseGridStructuredEditor.vue';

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

// jsdom 不排版：记下被要求滚到可见的那一项。
const scrolledTo: Element[] = [];
beforeEach(() => {
  scrolledTo.length = 0;
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    configurable: true,
    value(this: Element) { scrolledTo.push(this); },
  });
});
afterEach(() => {
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
});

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

it('选项很多时，方向键移动的高亮始终滚到可见，绕回第一项和筛选后列表回到顶部，鼠标改高亮不滚', async () => {
  const options = Array.from({ length: 40 }, (_, index) => ({ id: `o${index}`, name: `选项 ${index}`, color: 'blue' as const }));
  const current = shallowRef<GridEditSession>({
    ...session,
    column: { id: 'c_kind', label: '类型', type: 'select', width: 160, options },
  });
  const commitValue = vi.fn();
  const host = document.createElement('div');
  document.body.append(host);
  const app = createApp({
    render: () => h(BaseGridChoiceAndDateEditor, { session: current.value, onCommitValue: commitValue }),
  });
  app.mount(host);
  await nextTick();
  const search = host.querySelector('[data-choice-search] input, input[data-choice-search]');
  const list = host.querySelector<HTMLElement>('[role="listbox"]');
  if (!search || !list) throw new Error('选项列表没有渲染');
  const press = async (key: string) => {
    search.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    await nextTick();
    await nextTick();
  };
  const lastScrolled = () => scrolledTo[scrolledTo.length - 1]?.getAttribute('data-option-id');

  await press('ArrowUp');
  expect(lastScrolled()).toBe('o39');
  list.scrollTop = 900;
  await press('ArrowDown');
  expect(list.scrollTop).toBe(0);

  const scrolls = scrolledTo.length;
  host.querySelector('[data-option-id="o5"]')?.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
  await nextTick();
  expect(scrolledTo).toHaveLength(scrolls);

  list.scrollTop = 900;
  current.value = { ...current.value, filterQuery: '选项 3' };
  await nextTick();
  await nextTick();
  expect(list.scrollTop).toBe(0);
  await press('Enter');
  expect(commitValue).toHaveBeenLastCalledWith('o3', 'enter');
  app.unmount();
  host.remove();
});

it('负责人筛选后高亮回到第一项，回车选中它', async () => {
  const commitValue = vi.fn();
  const table: BaseGridTableSource = {
    containerId: 'table', columnIds: ['c_kind'], sorts: [],
    source: {
      readWindow: async () => ({ start: 0, rows: [], nextCursor: null }),
      count: async () => 0,
      locate: async () => null,
      subscribe: () => () => {},
      writeCell: async () => ({ ok: false, code: 'not_found', message: 'stub' }),
    },
    listAssigneeCandidates: async () => ['甲', '乙', '丙'].map(label => ({
      actor: { kind: 'agent' as const, id: label }, label,
    })),
  };
  const host = document.createElement('div');
  document.body.append(host);
  const app = createApp({
    render: () => h(BaseGridStructuredEditor, {
      session: { ...session, columnType: 'assignee' }, table, onCommitValue: commitValue,
    }),
  });
  app.mount(host);
  await vi.waitFor(() => expect(host.querySelectorAll('[data-assignee-key]')).toHaveLength(3));
  const search = host.querySelector<HTMLInputElement>('[data-assignee-search] input, input[data-assignee-search]');
  if (!search) throw new Error('负责人搜索框没有渲染');
  const press = (key: string) => search.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  press('ArrowUp');
  search.value = '乙';
  search.dispatchEvent(new Event('input', { bubbles: true }));
  await vi.waitFor(() => expect(host.querySelectorAll('[data-assignee-key]')).toHaveLength(1));
  press('Enter');
  expect(commitValue).toHaveBeenCalledTimes(1);
  app.unmount();
  host.remove();
});

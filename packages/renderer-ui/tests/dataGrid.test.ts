// @vitest-environment jsdom

import { afterEach, describe, expect, it } from 'vitest';
import { createApp, h, nextTick, ref, type App } from 'vue';
import { DataGrid, parseTabularText } from '../src';
import type { DataGridCellAddress, DataGridPasteBlock, DataGridRow } from '../src';

const mounted: Array<{ readonly app: App; readonly host: HTMLElement }> = [];

afterEach(() => {
  while (mounted.length > 0) {
    const item = mounted.pop();
    item?.app.unmount();
    item?.host.remove();
  }
});

interface GridEvents {
  readonly updates: Array<[DataGridCellAddress, string]>;
  readonly pastes: Array<[DataGridCellAddress, DataGridPasteBlock]>;
  readonly removedRows: number[];
  readonly removedColumns: number[];
}

/** 受控地挂一个表格：update-cell 写回状态，像真实调用方一样。 */
function mountGrid(): { readonly host: HTMLElement; readonly events: GridEvents } {
  const host = document.createElement('div');
  document.body.append(host);
  const columns = [{ id: 'a', title: '华东' }, { id: 'b', title: '华北' }];
  const rows = ref<DataGridRow[]>([
    { id: 'r1', label: '2023', cells: ['32', '24'] },
    { id: 'r2', label: '2024', cells: ['48', '3o'] },
  ]);
  const events: GridEvents = { updates: [], pastes: [], removedRows: [], removedColumns: [] };
  const app = createApp({
    render: () => h(DataGrid, {
      rowHeaderTitle: '类目',
      columns,
      rows: rows.value,
      valueKind: 'decimal',
      invalidCells: [{ row: 1, column: 1 }],
      'onUpdate-cell': (address: DataGridCellAddress, value: string) => {
        events.updates.push([address, value]);
        rows.value = rows.value.map((row, index) => (index === address.row && address.column >= 0
          ? { ...row, cells: row.cells.map((cell, column) => (column === address.column ? value : cell)) }
          : row));
      },
      onPaste: (address: DataGridCellAddress, block: DataGridPasteBlock) => events.pastes.push([address, block]),
      'onRemove-row': (row: number) => events.removedRows.push(row),
      'onRemove-column': (column: number) => events.removedColumns.push(column),
    }),
  });
  app.mount(host);
  mounted.push({ app, host });
  return { host, events };
}

function cell(host: HTMLElement, row: number, column: number): HTMLInputElement {
  const input = host.querySelector<HTMLInputElement>(`input[data-row="${row}"][data-column="${column}"]`);
  if (!input) throw new Error(`cell ${row}:${column} not found`);
  return input;
}

function press(input: HTMLInputElement, key: string, init: KeyboardEventInit = {}): void {
  input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));
}

describe('DataGrid', () => {
  it('表头、行头与数据格都可编辑，输入以坐标交给调用方', async () => {
    const { host, events } = mountGrid();
    const value = cell(host, 0, 1);
    value.value = '25';
    value.dispatchEvent(new Event('input'));
    const header = cell(host, -1, 0);
    header.value = '华南';
    header.dispatchEvent(new Event('input'));
    await nextTick();
    expect(events.updates).toEqual([[{ row: 0, column: 1 }, '25'], [{ row: -1, column: 0 }, '华南']]);
    expect(cell(host, 0, 1).getAttribute('inputmode')).toBe('decimal');
    expect(host.querySelector('.linnya-ui-data-grid__corner')?.textContent?.trim()).toBe('类目');
  });

  it('标红的格子带 aria-invalid，读屏软件能读到', () => {
    const { host } = mountGrid();
    expect(cell(host, 1, 1).getAttribute('aria-invalid')).toBe('true');
    expect(cell(host, 1, 1).closest('td')?.classList.contains('linnya-ui-is-invalid')).toBe(true);
    expect(cell(host, 0, 0).hasAttribute('aria-invalid')).toBe(false);
  });

  it('Enter 向下、Shift+Enter 向上；左右键只在光标到头时跨格；带 Cmd 的组合键留给宿主', () => {
    const { host } = mountGrid();
    const start = cell(host, 0, 0);
    start.focus();
    press(start, 'Enter');
    expect(document.activeElement).toBe(cell(host, 1, 0));
    press(cell(host, 1, 0), 'Enter', { shiftKey: true });
    expect(document.activeElement).toBe(cell(host, 0, 0));

    const middle = cell(host, 0, 0);
    middle.setSelectionRange(1, 1);
    press(middle, 'ArrowRight');
    expect(document.activeElement).toBe(middle);
    middle.setSelectionRange(2, 2);
    press(middle, 'ArrowRight');
    expect(document.activeElement).toBe(cell(host, 0, 1));

    const before = document.activeElement;
    press(cell(host, 0, 1), 'Enter', { metaKey: true });
    expect(document.activeElement).toBe(before);
  });

  it('粘贴整块交给调用方扩展；单个值按普通文字粘进当前格', () => {
    const { host, events } = mountGrid();
    const target = cell(host, 0, 0);
    const block = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(block, 'clipboardData', { value: { getData: () => '1\t2\n3\t4\n' } });
    target.dispatchEvent(block);
    expect(block.defaultPrevented).toBe(true);
    expect(events.pastes).toEqual([[{ row: 0, column: 0 }, [['1', '2'], ['3', '4']]]]);

    const single = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(single, 'clipboardData', { value: { getData: () => '42' } });
    target.dispatchEvent(single);
    expect(single.defaultPrevented).toBe(false);
    expect(events.pastes).toHaveLength(1);
  });

  it('删除行与列以序号交给调用方', () => {
    const { host, events } = mountGrid();
    host.querySelectorAll<HTMLButtonElement>('tbody .linnya-ui-data-grid__remove')[1]?.click();
    host.querySelectorAll<HTMLButtonElement>('thead .linnya-ui-data-grid__remove')[0]?.click();
    expect(events.removedRows).toEqual([1]);
    expect(events.removedColumns).toEqual([0]);
  });
});

describe('parseTabularText', () => {
  it('按表格软件的复制格式拆行拆格，去掉末尾空行，还原引号里的换行与引号', () => {
    expect(parseTabularText('a\tb\r\nc\td\r\n')).toEqual([['a', 'b'], ['c', 'd']]);
    expect(parseTabularText('"多\n行"\t"说""明"\n1\t2')).toEqual([['多\n行', '说"明'], ['1', '2']]);
    expect(parseTabularText('42')).toBeNull();
  });
});

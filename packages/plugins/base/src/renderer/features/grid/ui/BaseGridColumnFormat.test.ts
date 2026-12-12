// @vitest-environment jsdom
import type { BaseColumnMutation } from '@plugin/base/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, ref } from 'vue';
import { createDevGridFixture } from '../../../dev/devGridAdapter';
import type { BaseGridColumn, BaseGridTableSource } from '../definitions/gridTypes';
import BaseGrid from './BaseGrid.vue';

function stubViewportGeometry(width = 960, height = 420) {
  const spies = [
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(width),
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(height),
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(width),
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(height),
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement
    ) {
      return {
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: width,
        bottom: height,
        width,
        height,
        toJSON: () => ({}),
      };
    }),
  ];
  return () => {
    for (const spy of spies) spy.mockRestore();
  };
}

describe('BaseGrid 列格式设置与单行文本编辑', () => {
  const cleanups: (() => void)[] = [];

  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()?.();
  });

  it('列菜单为数字列与文本列提供格式入口，提交 kind=format；文本列显式单行在行高 88 下仍为单行输入', async () => {
    cleanups.push(stubViewportGeometry());

    const mutations: BaseColumnMutation[] = [];
    const columnsRef = ref<readonly BaseGridColumn[]>([
      { id: 'c0', label: '名称', type: 'text', width: 200, settings: { multiline: false }, multiline: false },
      { id: 'c1', label: '预算', type: 'number', width: 160 },
      { id: 'c2', label: '日期', type: 'date', width: 140 },
    ]);

    const fixture = createDevGridFixture({
      rows: 4,
      columns: 3,
      delayMs: 0,
      onColumnChange: change => {
        if (change.kind === 'format') {
          columnsRef.value = columnsRef.value.map(col =>
            col.id === change.columnId
              ? {
                  ...col,
                  settings: change.settings,
                  decimalPlaces: change.settings.decimalPlaces,
                  multiline: change.settings.multiline,
                }
              : col
          );
        }
      },
    });

    const origApply = fixture.source.columnOperations!.apply;
    const wrappedSource = {
      ...fixture.source,
      columnOperations: {
        ...fixture.source.columnOperations!,
        async apply(req: BaseColumnMutation) {
          mutations.push(req);
          return origApply(req);
        },
      },
    };

    const table: BaseGridTableSource = {
      source: wrappedSource,
      containerId: fixture.containerId,
      columnIds: columnsRef.value.map(c => c.id),
      sorts: [],
    };

    const host = document.createElement('div');
    document.body.appendChild(host);
    cleanups.push(() => host.remove());

    const app = createApp({
      render: () =>
        h(BaseGrid, {
          table,
          columns: columnsRef.value,
          rowHeight: 88,
        }),
    });
    app.mount(host);
    cleanups.push(() => app.unmount());

    await vi.waitFor(() => {
      expect(host.querySelector('.base-grid__cell[data-row-index="0"][data-column-id="c0"]')).not.toBeNull();
    });

    // 1. 行高 88 下，显式单行文本列（multiline: false）双击进入编辑器应为 <input> 而非 <textarea>
    const titleCell = host.querySelector<HTMLElement>(
      '.base-grid__cell[data-row-index="0"][data-column-id="c0"]'
    )!;
    expect(titleCell.getAttribute('data-text-single-line')).toBe('true');
    titleCell.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
    await nextTick();
    expect(titleCell.querySelector('input.base-grid__editor-input')).not.toBeNull();
    expect(titleCell.querySelector('textarea')).toBeNull();
    // 取消编辑
    titleCell
      .querySelector('input.base-grid__editor-input')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await nextTick();

    // 2. 日期列的「编辑列」弹窗不应出现数字格式开关
    const c2Header = host.querySelector<HTMLElement>('.base-grid__header-cell[data-column-id="c2"]')!;
    c2Header.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    await nextTick();
    document.querySelector<HTMLElement>('.base-grid__menu-opt--action-edit')?.click();
    await nextTick();
    expect(document.querySelector('[data-column-dialog="edit"]')).not.toBeNull();
    expect(document.querySelector('[data-format-grouping="true"]')).toBeNull();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await nextTick();

    // 3. 数字列经「编辑列」设置千分位 + 前缀 + 后缀后保存，提交 kind=format
    const c1Header = host.querySelector<HTMLElement>('.base-grid__header-cell[data-column-id="c1"]')!;
    c1Header.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    await nextTick();
    const editBtn = document.querySelector<HTMLElement>('.base-grid__menu-opt--action-edit');
    expect(editBtn).not.toBeNull();
    editBtn!.click();
    await nextTick();

    expect(document.querySelector('[data-column-dialog="edit"]')).not.toBeNull();
    // 开启千分位
    const groupingSwitch = document.querySelector<HTMLElement>('[data-format-grouping="true"]');
    expect(groupingSwitch).not.toBeNull();
    groupingSwitch!.click();
    await nextTick();
    // 填前缀 ¥ 与后缀 元
    const prefixInput = document.querySelector<HTMLInputElement>('[data-format-prefix="true"] input')
      ?? document.querySelector<HTMLInputElement>('input[data-format-prefix="true"]');
    const suffixInput = document.querySelector<HTMLInputElement>('[data-format-suffix="true"] input')
      ?? document.querySelector<HTMLInputElement>('input[data-format-suffix="true"]');
    expect(prefixInput).not.toBeNull();
    expect(suffixInput).not.toBeNull();
    prefixInput!.value = '¥';
    prefixInput!.dispatchEvent(new Event('input', { bubbles: true }));
    suffixInput!.value = '元';
    suffixInput!.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();

    expect(document.querySelector('[data-format-preview="true"]')?.textContent).toContain('¥12,345.678元');

    document.querySelector<HTMLButtonElement>('[data-edit-col-save="true"]')!.click();
    await vi.waitFor(() => {
      expect(document.querySelector('[data-column-dialog="edit"]')).toBeNull();
      expect(mutations).toHaveLength(1);
    });
    expect(mutations[0]).toMatchObject({
      kind: 'format',
      columnId: 'c1',
      settings: {
        useGrouping: true,
        prefix: '¥',
        suffix: '元',
      },
    });
  });
});

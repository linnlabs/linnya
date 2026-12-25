// @vitest-environment jsdom
import { readRowsByQuery } from '../../rowWindowTransport/queryRowReader';
import type {
  BaseChoiceDisplay,
  BaseColumnMutation,
  BaseColumnOperations,
  BaseRowWindowSource,
  BaseWindowRow,
} from '@plugin/base/shared';
import { describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, ref } from 'vue';
import { BaseBoardView } from '../../board';
import { BaseRecordDetailPanel } from '../../recordDetail';
import type { BaseGridColumn, BaseGridTableSource } from '../definitions/gridTypes';
import BaseGrid from './BaseGrid.vue';

function createChoiceDisplayFixture() {
  const appliedMutations: BaseColumnMutation[] = [];
  const columnsRef = ref<BaseGridColumn[]>([
    { id: 'c_title', label: '标题', type: 'text', width: 160, tagId: 'tag_1' },
    {
      id: 'c_status',
      label: '状态',
      type: 'status',
      width: 140,
      tagId: 'tag_1',
      options: [
        { id: 'st_todo', name: '待办', category: 'todo', color: 'gray' },
        { id: 'st_doing', name: '进行中', category: 'doing', color: 'blue' },
      ],
    },
    {
      id: 'c_priority',
      label: '优先级',
      type: 'select',
      width: 140,
      tagId: 'tag_1',
      options: [
        { id: 'p_high', name: '高优', color: 'red' },
        { id: 'p_low', name: '低优', color: 'green' },
      ],
    },
  ]);

  const rows: readonly BaseWindowRow[] = [
    {
      rowId: 'r0',
      version: 1,
      cells: { c_title: '核心脚本', c_status: 'st_doing', c_priority: 'p_high' },
    },
  ];

  let layoutRevision = 1;
  const columnOperations: BaseColumnOperations = {
    createMany: async () => ({ ok: false, code: 'unsupported', message: '此数据源不支持批量建列。' }),
    listTags: async () => [{ id: 'tag_1', name: '主表' }],
    previewType: async () => ({ ok: false, code: 'unsupported', message: 'unsupported' }),
    async apply(mutation) {
      appliedMutations.push(mutation);
      if (mutation.kind === 'display') {
        columnsRef.value = columnsRef.value.map(col =>
          col.id === mutation.columnId ? { ...col, choiceDisplay: mutation.choiceDisplay } : col
        );
      }
      return {
        ok: true,
        result: {
          columnId: 'columnId' in mutation ? mutation.columnId : 'c_title',
          revision: ++layoutRevision,
          changeId: null,
        },
      };
    },
  };

  const source: BaseRowWindowSource = {
    layoutTarget: { viewId: 'v1', expectedLayoutRevision: 1 },
    columnOperations,
    groups: async (_query, columnId) => ({
      groups:
        columnId === 'c_status'
          ? [{ key: 'st_doing', count: 1 }]
          : [{ key: 'p_high', count: 1 }],
      version: { dataRevision: 1, definitionRevision: 1, orderRevision: 1 },
    }),
    readWindow: async req => ({
      start: 0,
      rows: req.group
        ? rows.filter(r => r.cells[req.group!.columnId] === req.group!.key)
        : rows,
      nextCursor: null,
    }),
    count: async () => rows.length,
    locate: async (_q, rowId) => rows.findIndex(r => r.rowId === rowId),
    subscribe: () => () => {},
    writeCell: async () => ({ ok: true, result: { rowId: 'r0', columnId: 'c_title', version: 2 } }),
  };

  const table: BaseGridTableSource = {
    source,
    containerId: 'tbl_choice',
    columnIds: ['c_title', 'c_status', 'c_priority'],
  };

  return { columnsRef, appliedMutations, table };
}

async function flushUi(): Promise<void> {
  await nextTick();
  await new Promise(resolve => setTimeout(resolve, 25));
  await nextTick();
}

describe('choiceDisplay switching and rendering across grid, board, and detail', () => {
  it('switches status and select choiceDisplay via column menu apply(kind: display) and updates grid, board, and detail rendering', async () => {
    const { columnsRef, appliedMutations, table } = createChoiceDisplayFixture();
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(400);
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(900);
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(400);
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(900);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      width: 900,
      height: 400,
      right: 900,
      bottom: 400,
      toJSON: () => ({}),
    });
    const host = document.createElement('div');
    document.body.appendChild(host);

    const app = createApp({
      render: () =>
        h('div', [
          h(BaseGrid, {
            table,
            columns: columnsRef.value,
          }),
          h(BaseBoardView, {
            table,
            columns: columnsRef.value,
            titleColumnId: 'c_title',
            groupColumnId: 'c_status',
            cardColumnIds: ['c_title', 'c_priority'],
          }),
          h(BaseRecordDetailPanel, {
            table,
            tableRows: readRowsByQuery(table.source),
            rowId: 'r0',
            columns: columnsRef.value,
            titleColumnId: 'c_title',
          }),
        ]),
    });

    try {
      app.mount(host);
      await flushUi();

      // 默认：状态列为 symbol_text，单选列为 tag。
      expect(
        host
          .querySelector('.base-grid__cell[data-column-id="c_status"] [data-choice-display]')
          ?.getAttribute('data-choice-display')
      ).toBe('symbol_text');
      expect(
        host
          .querySelector('.base-grid__cell[data-column-id="c_priority"] [data-choice-display]')
          ?.getAttribute('data-choice-display')
      ).toBe('tag');
      expect(
        host
          .querySelector('[data-board-lane-key="s:st_doing"] [data-board-lane-choice-display]')
          ?.getAttribute('data-board-lane-choice-display')
      ).toBe('symbol_text');
      expect(
        host
          .querySelector('[data-detail-field-id="c_status"] [data-choice-display]')
          ?.getAttribute('data-choice-display')
      ).toBe('symbol_text');

      // 1. 打开状态列菜单 -> 编辑列 -> 切换显示方式为“标签”并保存。
      const statusHeader = host.querySelector<HTMLElement>(
        '.base-grid__header-cell[data-column-id="c_status"]'
      );
      statusHeader?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
      await flushUi();
      document.querySelector<HTMLElement>('.base-grid__menu-opt--action-edit')?.click();
      await flushUi();
      const statusDisplayTabs = Array.from(
        document.querySelectorAll<HTMLButtonElement>('[data-edit-col-choice-display="true"] [role="radio"]')
      );
      const tagTab = statusDisplayTabs.find(tab => tab.textContent?.trim() === '标签');
      expect(tagTab).toBeDefined();
      tagTab?.click();
      await flushUi();
      document.querySelector<HTMLButtonElement>('[data-edit-col-save="true"]')?.click();
      await flushUi();

      expect(appliedMutations).toContainEqual({
        kind: 'display',
        containerId: 'tbl_choice',
        columnId: 'c_status',
        tagId: 'tag_1',
        choiceDisplay: 'tag' satisfies BaseChoiceDisplay,
        expectedLayoutRevision: 1,
      });

      // 格子、看板泳道头、详情面板全部切换为 tag。
      expect(
        host
          .querySelector('.base-grid__cell[data-column-id="c_status"] [data-choice-display]')
          ?.getAttribute('data-choice-display')
      ).toBe('tag');
      expect(
        host
          .querySelector('[data-board-lane-key="s:st_doing"] [data-board-lane-choice-display]')
          ?.getAttribute('data-board-lane-choice-display')
      ).toBe('tag');
      expect(
        host
          .querySelector('[data-detail-field-id="c_status"] [data-choice-display]')
          ?.getAttribute('data-choice-display')
      ).toBe('tag');

      // 2. 打开优先级（单选）列菜单 -> 编辑列 -> 切换显示方式为“图形加文字”并保存。
      const prioHeader = host.querySelector<HTMLElement>(
        '.base-grid__header-cell[data-column-id="c_priority"]'
      );
      prioHeader?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
      await flushUi();
      document.querySelector<HTMLElement>('.base-grid__menu-opt--action-edit')?.click();
      await flushUi();
      const prioDisplayTabs = Array.from(
        document.querySelectorAll<HTMLButtonElement>('[data-edit-col-choice-display="true"] [role="radio"]')
      );
      const symbolTab = prioDisplayTabs.find(tab => tab.textContent?.trim() === '图形加文字');
      expect(symbolTab).toBeDefined();
      symbolTab?.click();
      await flushUi();
      document.querySelector<HTMLButtonElement>('[data-edit-col-save="true"]')?.click();
      await flushUi();

      expect(appliedMutations).toContainEqual({
        kind: 'display',
        containerId: 'tbl_choice',
        columnId: 'c_priority',
        tagId: 'tag_1',
        choiceDisplay: 'symbol_text' satisfies BaseChoiceDisplay,
        expectedLayoutRevision: 2,
      });

      // 格子、看板卡片字段、详情面板全部切换为 symbol_text。
      expect(
        host
          .querySelector('.base-grid__cell[data-column-id="c_priority"] [data-choice-display]')
          ?.getAttribute('data-choice-display')
      ).toBe('symbol_text');
      expect(
        host
          .querySelector('[data-board-card-field="c_priority"] [data-choice-display]')
          ?.getAttribute('data-choice-display')
      ).toBe('symbol_text');
      expect(
        host
          .querySelector('[data-detail-field-id="c_priority"] [data-choice-display]')
          ?.getAttribute('data-choice-display')
      ).toBe('symbol_text');
    } finally {
      app.unmount();
      host.remove();
      vi.restoreAllMocks();
    }
  });
});

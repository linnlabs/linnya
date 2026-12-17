// @vitest-environment jsdom
import { readRowsByQuery } from '../base/src/renderer/features/rowWindowTransport/queryRowReader';
import assert from 'node:assert/strict';
import { createApp, h, shallowRef } from 'vue';
import { createPinia } from 'pinia';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  registerMessageCatalogs,
  unregisterMessageCatalogOwner,
  useLocalizationStore,
} from '@app/localization';
import { markReviewViewed } from '../base/src/backend/features/agentReview';
import BaseTable from '../base/src/renderer/features/baseDocument/BaseTable.vue';
import { createMemoryRowWindowSource } from '../base/src/renderer/dev/memoryRowWindowSource';
import { baseMessages } from '../base/src/renderer/features/localization/messages';
import type { BaseRowWindowSource } from '../base/src/shared/definitions/rowWindow';
import type { BaseGridColumn, BaseGridTableSource } from '../base/src/renderer/features/grid';
import {
  agentReviewMessage,
  REVIEW_PAGE_SIZE,
  type BaseAgentGroup,
  type BaseAgentReviewPort,
} from '../base/src/shared/features/agentReview/messages';

function fixtureReviewPort(
  source: BaseRowWindowSource,
  read: () => BaseAgentGroup | null,
  update: BaseAgentReviewPort['update']
): BaseAgentReviewPort {
  return {
    async list() {
      const current = read();
      if (!current) return [];
      const { records, ...header } = current;
      const counts = { added: 0, updated: 0, deleted: 0, cells: 0 };
      for (const record of records) {
        counts[record.kind]++;
        counts.cells += record.cells.length;
      }
      return [{ ...header, counts }];
    },
    async page(_containerId, _groupId, offset, view) {
      const records = read()?.records ?? [];
      const byId = new Map(records.map(record => [record.rowId, record]));
      const query = view?.query;
      const window = query && await source.readWindow({
        ...query,
        columnIds: [],
        window: { kind: 'range', start: 0, limit: Math.max(1, await source.count(query)) },
      });
      const visible = (window?.rows ?? []).map(row => byId.get(row.rowId))
        .filter(record => record !== undefined)
        .filter(record => record.kind !== 'deleted');
      const visibleIds = new Set(visible.map(record => record.rowId));
      const page = [...visible, ...records.filter(record => !visibleIds.has(record.rowId))]
        .slice(offset, offset + REVIEW_PAGE_SIZE);
      return { records: page, visibleRowIds: page.map(record => record.rowId).filter(id => visibleIds.has(id)) };
    },
    async rows(_containerId, _groupId, ids) {
      return (read()?.records ?? []).filter(record => ids.includes(record.rowId));
    },
    subscribe() {
      return () => {};
    },
    update,
  };
}

// jsdom 没有 ResizeObserver；表格底部提示条避让审阅条（useFloatingNoticeLift）在真实界面里靠它重新测量。
// 这里只验证审阅流程，不验证排布，给一个什么都不做的替身即可。
class InertResizeObserver implements ResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', InertResizeObserver);
});

afterEach(() => {
  unregisterMessageCatalogOwner(baseMessages.owner);
  vi.unstubAllGlobals();
});

it('selects review targets and clears markers when a cell or its record is opened', async () => {
  const now = Date.now();
  const group: BaseAgentGroup = {
    id: 'review',
    conversationId: 'planner',
    runIds: ['draft'],
    lastWriteAt: now,
    version: 1,
    records: ['r0', 'r1', 'r2'].map(rowId => ({
      rowId,
      title: rowId,
      kind: 'updated',
      version: 1,
      viewed: false,
      cells: ['c0', 'c1'].map(columnId => ({
        columnId,
        writtenAt: now,
        version: 1,
        viewed: false,
      })),
    })),
  };
  let current: BaseAgentGroup | null = group;
  const update = vi.fn<BaseAgentReviewPort['update']>(async input => {
    const msg = agentReviewMessage.parse(JSON.parse(JSON.stringify(input)));
    assert(current && (msg.op === 'finish' || msg.op === 'view'));
    current = msg.op === 'finish' ? null : (markReviewViewed(current, msg) ?? current);
    return true;
  });
  const memory = createMemoryRowWindowSource({ rows: 3, columns: 2, delayMs: 0 });
  const agentReview = fixtureReviewPort(memory.source, () => current, update);
  const table = { ...memory, source: { ...memory.source, agentReview } };
  registerMessageCatalogs(baseMessages);
  const pinia = createPinia();
  useLocalizationStore(pinia).setCurrentLocale('en-US');
  const root = document.createElement('div');
  document.body.appendChild(root);
  const app = createApp({
    render: () =>
      h(BaseTable, {
        table,
        tableRows: readRowsByQuery(memory.source),
        emptyText: 'No columns',
        columns: [
          { id: 'c0', label: 'Title', width: 140, type: 'text' },
          { id: 'c1', label: 'Description', width: 140, type: 'text' },
        ],
        tableColumns: [
          { id: 'c0', label: 'Title', width: 140, type: 'text' },
          { id: 'c1', label: 'Description', width: 140, type: 'text' },
        ],
      }),
  }).use(pinia);
  const dot = '[data-cell-source="true"]';
  const cell = (row: string, column: string) =>
    `.base-grid__cell[data-row-id="${row}"][data-column-id="${column}"]`;
  try {
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(960);
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(600);
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(960);
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(600);
    app.mount(root);
    await vi.waitFor(() => expect(root.querySelectorAll(dot)).toHaveLength(6));
    await vi.waitFor(() =>
      expect(root.querySelector('.base-agent-review__position')?.textContent).toBe('1 / 6')
    );
    expect(root.querySelector('.base-agent-review__summary')?.textContent).toContain(
      'Agent modified 3 records · 6 cells'
    );
    root.querySelector<HTMLButtonElement>('button[aria-label="Next change"]')?.click();
    await vi.waitFor(() => {
      expect(root.querySelector(`${cell('r0', 'c0')}[data-active="true"]`)).toBeTruthy();
      expect(root.querySelector(`${cell('r0', 'c0')} ${dot}`)).toBeNull();
      expect(root.querySelectorAll(dot)).toHaveLength(5);
    });
    root
      .querySelector(cell('r0', 'c1'))
      ?.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true }));
    await vi.waitFor(() => expect(root.querySelectorAll(dot)).toHaveLength(4));
    root
      .querySelector<HTMLButtonElement>(
        '.base-grid__row[data-row-index="1"] [data-row-action="expand-detail"]'
      )
      ?.click();
    await vi.waitFor(() => {
      expect(root.querySelector('[data-detail-title-trigger="true"]')).toBeTruthy();
      expect(root.querySelectorAll(dot)).toHaveLength(2);
    });
    expect(
      update.mock.calls.map(([request]) => {
        assert(request.op === 'view');
        return [request.rowId, request.columnId];
      })
    ).toEqual([
      ['r0', 'c0'],
      ['r0', 'c1'],
      ['r1', undefined],
    ]);
    root
      .querySelector<HTMLButtonElement>(
        '.base-agent-review__bar .linnya-toolbar-group:last-child button'
      )
      ?.click();
    await vi.waitFor(() => {
      expect(root.querySelector('.base-agent-review')).toBeNull();
      expect(root.querySelectorAll(dot)).toHaveLength(0);
    });
  } finally {
    app.unmount();
    root.remove();
    vi.restoreAllMocks();
  }
});

it('uses current row and column order for the review list and skips filtered or hidden changes', async () => {
  const now = Date.now();
  let group: BaseAgentGroup = {
    id: 'review-order',
    conversationId: 'editor',
    runIds: ['draft'],
    lastWriteAt: now,
    version: 1,
    records: ['r2', 'r0', 'r1'].map(rowId => ({
      rowId,
      title: rowId,
      kind: 'updated',
      version: 1,
      viewed: false,
      cells: ['c2', 'c0'].map(columnId => ({
        columnId,
        writtenAt: now,
        version: 1,
        viewed: false,
      })),
    })),
  };
  const memory = createMemoryRowWindowSource({ rows: 3, columns: 3, delayMs: 0 });
  const update = vi.fn<BaseAgentReviewPort['update']>(async input => {
    const msg = agentReviewMessage.parse(input);
    assert(msg.op === 'view');
    group = markReviewViewed(group, msg) ?? group;
    return true;
  });
  const agentReview = fixtureReviewPort(memory.source, () => group, update);
  const table = shallowRef<BaseGridTableSource>({
    ...memory,
    source: { ...memory.source, agentReview },
  });
  const pinia = createPinia();
  registerMessageCatalogs(baseMessages);
  useLocalizationStore(pinia).setCurrentLocale('en-US');
  const root = document.createElement('div');
  document.body.appendChild(root);
  const columns: BaseGridColumn[] = [
    { id: 'c0', label: 'Title', width: 140, type: 'text' },
    { id: 'c1', label: 'Number', width: 140, type: 'number' },
    { id: 'c2', label: 'Status', width: 140, type: 'text' },
  ];
  const app = createApp({
    render: () =>
      h(BaseTable, {
        table: table.value,
        tableRows: readRowsByQuery(memory.source),
        emptyText: 'No columns',
        columns: columns.filter(column => table.value.columnIds.includes(column.id)),
        tableColumns: columns,
      }),
  }).use(pinia);
  const texts = (selector: string) =>
    [...root.querySelectorAll(selector)].map(el => el.textContent?.trim());
  const titles = '.base-agent-review__record-title';
  try {
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(960);
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(600);
    app.mount(root);
    const summary = '.base-agent-review__summary';
    await vi.waitFor(() => expect(root.querySelector(summary)).toBeTruthy());
    root.querySelector<HTMLButtonElement>(summary)?.click();
    await vi.waitFor(() => expect(texts(titles)).toEqual(['r0', 'r1', 'r2']));
    expect(texts('.base-agent-review__records li:first-child button')).toEqual(['Title', 'Status']);

    table.value = { ...table.value, sorts: [{ columnId: 'c0', direction: 'desc' }] };
    await vi.waitFor(() => expect(texts(titles)).toEqual(['r2', 'r1', 'r0']));
    table.value = {
      ...table.value,
      columnIds: ['c0', 'c1'],
      filter: { kind: 'all', terms: [{ kind: 'equals', fieldId: 'c0', value: '资料 2' }] },
    };
    await vi.waitFor(() => {
      expect(texts(titles)).toEqual(['r1', 'r1', 'r2', 'r0']);
      expect(texts('.base-agent-review__hidden h3')).toEqual(['Not shown in this view']);
    });
    expect(root.querySelector('.base-agent-review__hidden button')).toBeNull();
    expect(texts('.base-agent-review__position')).toEqual(['1 / 6']);
    expect(texts(summary)).toEqual(['Agent modified 3 records · 6 cells']);
    root.querySelector<HTMLButtonElement>('button[aria-label="Previous change"]')?.click();
    await vi.waitFor(() => {
      expect(update).toHaveBeenCalledWith(expect.objectContaining({ rowId: 'r1', columnId: 'c0' }));
      expect(
        root.querySelector('[data-active="true"][data-row-id="r1"][data-column-id="c0"]')
      ).toBeTruthy();
    });
    expect(root.querySelector('[data-record-detail-panel="true"]')).toBeNull();
  } finally {
    app.unmount();
    root.remove();
    vi.restoreAllMocks();
  }
});

it('states the whole group total when the review bar shows one page of a larger group', async () => {
  const now = Date.now();
  // 250 条修改（每条 2 格）在前，222 条新增在后：共 472 行，审阅目标 500 + 222 = 722 个。
  const group: BaseAgentGroup = {
    id: 'bulk',
    conversationId: 'importer',
    runIds: ['import'],
    lastWriteAt: now,
    version: 1,
    records: Array.from({ length: 472 }, (_, i) =>
      i < 250
        ? {
            rowId: `r${i}`,
            title: `r${i}`,
            kind: 'updated' as const,
            version: 1,
            viewed: false,
            cells: ['c0', 'c1'].map(columnId => ({
              columnId,
              writtenAt: now,
              version: 1,
              viewed: false,
            })),
          }
        : { rowId: `r${i}`, title: `r${i}`, kind: 'added' as const, version: 1, viewed: false, cells: [] }
    ),
  };
  const memory = createMemoryRowWindowSource({ rows: 472, columns: 2, delayMs: 0 });
  const agentReview = fixtureReviewPort(memory.source, () => group, vi.fn(async () => true));
  const pinia = createPinia();
  registerMessageCatalogs(baseMessages);
  useLocalizationStore(pinia).setCurrentLocale('zh-CN');
  const root = document.createElement('div');
  document.body.appendChild(root);
  const app = createApp({
    render: () =>
      h(BaseTable, {
        table: { ...memory, source: { ...memory.source, agentReview } },
        tableRows: readRowsByQuery(memory.source),
        emptyText: '没有列',
        columns: [
          { id: 'c0', label: '标题', width: 140, type: 'text' },
          { id: 'c1', label: '说明', width: 140, type: 'text' },
        ],
        tableColumns: [
          { id: 'c0', label: '标题', width: 140, type: 'text' },
          { id: 'c1', label: '说明', width: 140, type: 'text' },
        ],
      }),
  }).use(pinia);
  const position = () =>
    [...root.querySelectorAll('.base-agent-review__bar .base-agent-review__position')].map(el =>
      el.textContent?.trim()
    );
  const nextPage = () =>
    root.querySelector<HTMLButtonElement>('button[aria-label="下一页改动"]')?.click();
  try {
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(960);
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(600);
    app.mount(root);
    // 第一页 200 行都是修改，各 2 格：本页 400 个目标。
    await vi.waitFor(() => expect(position()).toEqual(['1 / 400（本页，共 722）']));
    root.querySelector<HTMLButtonElement>('.base-agent-review__summary')?.click();
    await vi.waitFor(() => expect(root.querySelector('button[aria-label="下一页改动"]')).toBeTruthy());
    nextPage();
    // 第二页：50 条修改（100 格）加 150 条新增。
    await vi.waitFor(() => expect(position()).toEqual(['1 / 250（本页，共 722）']));
    nextPage();
    await vi.waitFor(() => expect(position()).toEqual(['1 / 72（本页，共 722）']));
  } finally {
    app.unmount();
    root.remove();
    vi.restoreAllMocks();
  }
});

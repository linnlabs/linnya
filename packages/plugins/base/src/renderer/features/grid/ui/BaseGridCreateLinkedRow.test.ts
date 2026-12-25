// @vitest-environment jsdom
import { showNotice } from '../../../shared/testkit/workspaceNotifications';
import type { JsonValue } from '@app/schemas';
import type {
  BaseCreateLinkedRow,
  BaseRowChange,
  BaseRowWindowSource,
  BaseWindowRow,
} from '@plugin/base/shared';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick } from 'vue';
import type {
  BaseGridColumn,
  BaseGridRelationCandidate,
  BaseGridRelationTargetTable,
  BaseGridTableSource,
} from '../definitions/gridTypes';
import { parseRelationValue } from '../functions/cellValueParsing';
import { clearTableUndoHistory } from '../orchestration/useTableUndoHistory';
import BaseGrid from './BaseGrid.vue';

function flushMicrotasks(): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, 20));
}

function stubViewportGeometry(width = 720, height = 360) {
  const spies = [
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(width),
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(height),
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(width),
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(height),
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: width,
      bottom: height,
      width,
      height,
      toJSON: () => ({}),
    })),
  ];
  return () => {
    for (const spy of spies) spy.mockRestore();
  };
}

function createRelationGridHarness(options?: {
  readonly targetTables?: readonly BaseGridRelationTargetTable[];
  readonly initialTargets?: readonly BaseGridRelationCandidate[];
  /** 第一行关联格的初始目标，省略时关联“既有客户”一条记录。 */
  readonly firstRowTargets?: readonly { readonly kind: 'record' | 'document'; readonly id: string }[];
  readonly failCreateMessage?: string;
  /** 候选搜索只返回这么多条，模拟目标表很大、已选目标不在前几条候选里。 */
  readonly candidateLimit?: number;
  /** 读可新建记录的表失败时抛出的原因。 */
  readonly failTargetTablesMessage?: string;
  /** 搜索目标记录失败时抛出的原因。 */
  readonly failSearchMessage?: string;
}) {
  const containerId = `rel-create-${Math.random().toString(36).slice(2, 8)}`;
  clearTableUndoHistory(containerId);

  const rowStore = new Map<string, { version: number; cells: Record<string, JsonValue> }>([
    [
      'r0',
      {
        version: 1,
        cells: {
          c0: '主记录 A',
          c1: {
            kind: 'relation',
            targets: (options?.firstRowTargets ?? [{ kind: 'record', id: 'target_existing' }]).map(
              target => ({ kind: target.kind, id: target.id })
            ),
          },
        },
      },
    ],
    [
      'r1',
      {
        version: 1,
        cells: {
          c0: '主记录 B',
          c1: null,
        },
      },
    ],
  ]);
  const rowOrder = ['r0', 'r1'];
  const listeners = new Set<(change: BaseRowChange) => void>();

  const targetRows: BaseGridRelationCandidate[] = [
    ...(options?.initialTargets ?? [
      { kind: 'record', id: 'target_existing', title: '既有客户', subtitle: '客户表' },
    ]),
  ];
  const createCalls: BaseCreateLinkedRow[] = [];

  const columns: BaseGridColumn[] = [
    { id: 'c0', label: '标题', type: 'text', width: 160 },
    { id: 'c1', label: '客户', type: 'relation', width: 220, targetTableId: 'tbl_customers' },
  ];

  function notifyRow(rowId: string, version: number): void {
    for (const listener of listeners) {
      listener({ containerId, rowId, version });
    }
  }

  function projectRow(rowId: string, columnIds: readonly string[]): BaseWindowRow {
    const entry = rowStore.get(rowId)!;
    const cells: Record<string, JsonValue> = {};
    for (const id of columnIds) cells[id] = entry.cells[id] ?? null;
    const relationItems = parseRelationValue(cells.c1)?.targets.map(target => ({
      ...target,
      title: targetRows.find(item => item.kind === target.kind && item.id === target.id)?.title ?? target.id,
    }));
    return {
      rowId,
      version: entry.version,
      cells,
      presentation: relationItems && {
        c1: { relationItems, text: relationItems.map(item => item.title).join('、'), sortKey: null },
      },
    };
  }

  const source: BaseRowWindowSource = {
    async readWindow(request) {
      const start = request.window.kind === 'range' ? request.window.start : 0;
      const slice = rowOrder.slice(start, start + request.window.limit);
      return {
        start,
        rows: slice.map(id => projectRow(id, request.columnIds)),
        nextCursor: null,
      };
    },
    async count() {
      return rowOrder.length;
    },
    async locate(_query, rowId) {
      const idx = rowOrder.indexOf(rowId);
      return idx >= 0 ? idx : null;
    },
    subscribe(_cid, listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async writeCell(req) {
      const entry = rowStore.get(req.rowId);
      if (!entry) return { ok: false, code: 'not_found', message: '行不存在' };
      if (entry.version !== req.expectedVersion) {
        return { ok: false, code: 'version_conflict', message: '版本冲突' };
      }
      entry.version += 1;
      entry.cells = { ...entry.cells, [req.columnId]: req.value };
      notifyRow(req.rowId, entry.version);
      return { ok: true, result: { rowId: req.rowId, columnId: req.columnId, version: entry.version } };
    },
    operations: {
      async addRow() {
        return { ok: false, code: 'unsupported', message: 'unsupported' };
      },
      async deleteRow() {
        return { ok: false, code: 'unsupported', message: 'unsupported' };
      },
      async moveRow() {
        return { ok: false, code: 'unsupported', message: 'unsupported' };
      },
      async saveViewColumns() {
        return { ok: false, code: 'unsupported', message: 'unsupported' };
      },
      async writeCells(req) {
        const result: Array<{ rowId: string; columnId: string; version: number; value: JsonValue }> = [];
        for (const item of req.cells) {
          const entry = rowStore.get(item.rowId);
          if (!entry) {
            return {
              ok: false,
              code: 'not_found',
              message: '行不存在',
              cells: [{ rowId: item.rowId, columnId: item.columnId, code: 'not_found' }],
            };
          }
          if (entry.version !== item.expectedVersion) {
            return {
              ok: false,
              code: 'version_conflict',
              message: '版本冲突',
              cells: [{ rowId: item.rowId, columnId: item.columnId, code: 'version_conflict' }],
            };
          }
        }
        const bumped = new Map<string, number>();
        for (const item of req.cells) {
          const entry = rowStore.get(item.rowId)!;
          if (!bumped.has(item.rowId)) {
            entry.version += 1;
            bumped.set(item.rowId, entry.version);
          }
          entry.cells = { ...entry.cells, [item.columnId]: item.value };
          result.push({
            rowId: item.rowId,
            columnId: item.columnId,
            version: entry.version,
            value: item.value,
          });
        }
        for (const [rowId, ver] of bumped) notifyRow(rowId, ver);
        return { ok: true, result };
      },
      async createLinkedRow(req) {
        createCalls.push(req);
        if (options?.failCreateMessage) {
          return { ok: false, code: 'invalid_definition', message: options.failCreateMessage };
        }
        const entry = rowStore.get(req.rowId);
        if (!entry) return { ok: false, code: 'record_unavailable', message: '要建立关联的记录已不在这张表中。' };
        if (entry.version !== req.expectedVersion) {
          return { ok: false, code: 'version_conflict', message: '要建立关联的记录已更改，请刷新后重试。' };
        }
        const targetRowId = `target_new_${createCalls.length}`;
        targetRows.push({
          kind: 'record',
          id: targetRowId,
          title: req.title,
          subtitle: req.targetTableId,
        });
        const prev = entry.cells[req.columnId];
        const prevTargets =
          prev && typeof prev === 'object' && !Array.isArray(prev) && prev.kind === 'relation' && Array.isArray(prev.targets)
            ? prev.targets
            : [];
        entry.version += 1;
        entry.cells = {
          ...entry.cells,
          [req.columnId]: {
            kind: 'relation',
            targets: [...prevTargets, { kind: 'record', id: targetRowId }],
          },
        };
        notifyRow(req.rowId, entry.version);
        return { ok: true, result: { targetRowId, version: entry.version } };
      },
    },
  };

  const targetTables: readonly BaseGridRelationTargetTable[] = options?.targetTables ?? [
    { id: 'tbl_customers', name: '客户表' },
  ];

  const table: BaseGridTableSource = {
    source,
    containerId,
    columnIds: ['c0', 'c1'],
    sorts: [],
    searchRelationTargets: async ({ query }) => {
      if (options?.failSearchMessage) throw new Error(options.failSearchMessage);
      const folded = query.trim().toLowerCase();
      const matches = folded
        ? targetRows.filter(item => item.title.toLowerCase().includes(folded))
        : [...targetRows];
      return matches.slice(0, options?.candidateLimit ?? matches.length);
    },
    listRelationTargetTables: async () => {
      if (options?.failTargetTablesMessage) throw new Error(options.failTargetTablesMessage);
      return targetTables;
    },
  };

  const restoreGeometry = stubViewportGeometry();
  const host = document.createElement('div');
  host.style.width = '720px';
  host.style.height = '360px';
  document.body.appendChild(host);

  let gridRef: InstanceType<typeof BaseGrid> | null = null;
  const app = createApp({
    render() {
      return h(BaseGrid, {
        ref: el => {
          gridRef = el as InstanceType<typeof BaseGrid> | null;
        },
        table,
        columns,
        rowHeight: 36,
      });
    },
  });
  app.mount(host);

  return {
    containerId,
    host,
    table,
    rowStore,
    targetRows,
    createCalls,
    getGrid: () => gridRef,
    cleanup() {
      app.unmount();
      host.remove();
      restoreGeometry();
      clearTableUndoHistory(containerId);
    },
  };
}

// 方向键和筛选会把高亮项滚到可见，jsdom 不实现滚动。
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
});
afterAll(() => {
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
});

describe('BaseGrid relation createLinkedRow', () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()?.();
  });

  it('shows 新建『xxx』 when no target matches, links created row, and undo unlinks only with notice', async () => {
    const harness = createRelationGridHarness();
    cleanups.push(harness.cleanup);
    await flushMicrotasks();

    const relCell = harness.host.querySelector<HTMLElement>(
      '.base-grid__cell[data-row-id="r0"][data-column-id="c1"]'
    );
    expect(relCell).not.toBeNull();
    relCell!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await flushMicrotasks();

    const searchInput = document.body.querySelector<HTMLInputElement>(
      '[data-relation-search="true"] input, input[data-relation-search="true"]'
    );
    expect(searchInput).not.toBeNull();

    // 匹配已有目标时不显示新建项。
    searchInput!.value = '既有';
    searchInput!.dispatchEvent(new Event('input', { bubbles: true }));
    await flushMicrotasks();
    expect(document.body.querySelector('[data-relation-create-row="true"]')).toBeNull();

    // 无匹配目标时显示“新建『xxx』”。
    searchInput!.value = '新建客户甲';
    searchInput!.dispatchEvent(new Event('input', { bubbles: true }));
    await flushMicrotasks();

    const createItem = document.body.querySelector<HTMLElement>('[data-relation-create-row="true"]');
    expect(createItem).not.toBeNull();
    expect(createItem!.textContent).toContain('新建『新建客户甲』');

    createItem!.click();
    await flushMicrotasks();
    await nextTick();

    expect(harness.createCalls).toHaveLength(1);
    expect(harness.createCalls[0]).toEqual({
      containerId: harness.containerId,
      rowId: 'r0',
      columnId: 'c1',
      expectedVersion: 1,
      expectedValue: { kind: 'relation', targets: [{ kind: 'record', id: 'target_existing' }] },
      targetTableId: 'tbl_customers',
      title: '新建客户甲',
    });

    // 目标表已新增一条，来源行已关联两条。
    expect(harness.targetRows.some(r => r.title === '新建客户甲')).toBe(true);
    expect(harness.rowStore.get('r0')?.cells.c1).toEqual({
      kind: 'relation',
      targets: [
        { kind: 'record', id: 'target_existing' },
        { kind: 'record', id: 'target_new_1' },
      ],
    });

    // 浮层已关闭且可撤销；撤销只解除关联，不删除目标行，并显示提示。
    expect(document.body.querySelector('[data-floating-editor="true"]')).toBeNull();
    const grid = harness.getGrid() as unknown as {
      undo: () => Promise<{ performed: boolean; notice: string | null }>;
      redo: () => Promise<{ performed: boolean; notice: string | null }>;
      getUndoState: () => { canUndo: boolean; canRedo: boolean };
    };
    expect(grid.getUndoState().canUndo).toBe(true);

    const undoRes = await grid.undo();
    await flushMicrotasks();
    await nextTick();
    expect(undoRes.performed).toBe(true);
    expect(undoRes.notice).toContain('解除关联');
    expect(harness.targetRows.some(r => r.title === '新建客户甲')).toBe(true);

    expect(showNotice).toHaveBeenCalledWith(expect.stringContaining('解除关联'), 'info');

    expect(harness.rowStore.get('r0')?.cells.c1).toEqual({
      kind: 'relation',
      targets: [{ kind: 'record', id: 'target_existing' }],
    });

    // 重做重新关联目标行。
    const redoRes = await grid.redo();
    await flushMicrotasks();
    expect(redoRes.performed).toBe(true);
    expect(harness.rowStore.get('r0')?.cells.c1).toEqual({
      kind: 'relation',
      targets: [
        { kind: 'record', id: 'target_existing' },
        { kind: 'record', id: 'target_new_1' },
      ],
    });
  });

  it('supports Enter key creation and multiple legal target tables', async () => {
    const harness = createRelationGridHarness({
      targetTables: [
        { id: 'tbl_a', name: 'A 表' },
        { id: 'tbl_b', name: 'B 表' },
      ],
    });
    cleanups.push(harness.cleanup);
    await flushMicrotasks();

    const relCell = harness.host.querySelector<HTMLElement>(
      '.base-grid__cell[data-row-id="r1"][data-column-id="c1"]'
    );
    relCell!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await flushMicrotasks();

    const searchInput = document.body.querySelector<HTMLInputElement>(
      '[data-relation-search="true"] input, input[data-relation-search="true"]'
    );
    searchInput!.value = '跨表条目';
    searchInput!.dispatchEvent(new Event('input', { bubbles: true }));
    await flushMicrotasks();

    const items = document.body.querySelectorAll<HTMLElement>('[data-relation-create-row="true"]');
    expect(items).toHaveLength(2);
    expect(items[0]!.textContent).toContain('新建『跨表条目』（A 表）');
    expect(items[1]!.textContent).toContain('新建『跨表条目』（B 表）');

    const editorBody = document.body.querySelector<HTMLElement>('[data-editor-type="relation"]');
    editorBody!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    await nextTick();
    editorBody!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await flushMicrotasks();

    expect(harness.createCalls).toHaveLength(1);
    expect(harness.createCalls[0]?.targetTableId).toBe('tbl_b');
    expect(harness.createCalls[0]?.title).toBe('跨表条目');
  });

  it('keeps popover open and shows error when createLinkedRow fails', async () => {
    const harness = createRelationGridHarness({
      failCreateMessage: '目标表没有可写的标题列。',
    });
    cleanups.push(harness.cleanup);
    await flushMicrotasks();

    const relCell = harness.host.querySelector<HTMLElement>(
      '.base-grid__cell[data-row-id="r1"][data-column-id="c1"]'
    );
    relCell!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await flushMicrotasks();

    const searchInput = document.body.querySelector<HTMLInputElement>(
      '[data-relation-search="true"] input, input[data-relation-search="true"]'
    );
    searchInput!.value = '失败条目';
    searchInput!.dispatchEvent(new Event('input', { bubbles: true }));
    await flushMicrotasks();

    const createItem = document.body.querySelector<HTMLElement>('[data-relation-create-row="true"]');
    createItem!.click();
    await flushMicrotasks();

    expect(document.body.querySelector('[data-floating-editor="true"]')).not.toBeNull();
    const errEl = document.body.querySelector<HTMLElement>('.base-grid__popover-error');
    expect(errEl?.textContent).toContain('目标表没有可写的标题列');
  });
});

describe('BaseGrid relation cell left without changes', () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()?.();
  });

  // 误双击关联格再退出编辑是常见操作：不能写库，格子也要继续显示目标标题，而不是退成目标 ID。
  it('keeps the stored targets and the shown titles after double-click and confirming without edits', async () => {
    const harness = createRelationGridHarness({
      initialTargets: [
        { kind: 'record', id: 'target_existing', title: '既有客户', subtitle: '客户表' },
        { kind: 'document', id: 'doc_outline', title: '第一章章纲.md' },
      ],
      firstRowTargets: [
        { kind: 'document', id: 'doc_outline' },
        { kind: 'record', id: 'target_existing' },
      ],
    });
    cleanups.push(harness.cleanup);
    await flushMicrotasks();

    const cellSelector = '.base-grid__cell[data-row-id="r0"][data-column-id="c1"]';
    const storedBefore = structuredClone(harness.rowStore.get('r0'));
    expect(harness.host.querySelector(cellSelector)?.textContent).toContain('第一章章纲.md');

    harness.host.querySelector<HTMLElement>(cellSelector)!
      .dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await flushMicrotasks();
    const editorBody = document.body.querySelector<HTMLElement>('[data-editor-type="relation"]');
    expect(editorBody).not.toBeNull();

    // ⌘↩ 提交编辑：和点别处一样走提交，而不是取消。
    editorBody!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true })
    );
    await flushMicrotasks();
    await nextTick();

    expect(document.body.querySelector('[data-editor-type="relation"]')).toBeNull();
    expect(harness.rowStore.get('r0')).toEqual(storedBefore);
    const cellText = harness.host.querySelector(cellSelector)?.textContent ?? '';
    expect(cellText).toContain('第一章章纲.md');
    expect(cellText).toContain('既有客户');
    expect(cellText).not.toContain('doc_outline');
    expect(cellText).not.toContain('target_existing');
  });
});

describe('BaseGrid relation editor names and failures', () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()?.();
  });

  // 目标表很大时，已选目标常常不在候选的前几十条里；已选标签仍要显示标题，不能退成目标 ID。
  it('shows titles of selected targets that are not among the loaded candidates', async () => {
    const harness = createRelationGridHarness({
      initialTargets: [
        { kind: 'record', id: 'target_first', title: '排在前面的客户' },
        { kind: 'record', id: 'target_far', title: '排在很后面的客户' },
      ],
      firstRowTargets: [{ kind: 'record', id: 'target_far' }],
      candidateLimit: 1,
    });
    cleanups.push(harness.cleanup);
    await flushMicrotasks();

    harness.host
      .querySelector<HTMLElement>('.base-grid__cell[data-row-id="r0"][data-column-id="c1"]')!
      .dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await flushMicrotasks();

    const candidateIds = [
      ...document.body.querySelectorAll<HTMLElement>('[data-relation-candidate-id]'),
    ].map(el => el.dataset.relationCandidateId);
    expect(candidateIds).toEqual(['target_first']);
    const selected = document.body.querySelector('.base-grid__relation-selected')?.textContent ?? '';
    expect(selected).toContain('排在很后面的客户');
    expect(selected).not.toContain('target_far');
  });

  // 读可新建记录的表出错时要说出来，不能当成“没有表”悄悄不给新建，也不能把表 ID 当表名。
  it('reports a failure to load the tables a new linked record can go into', async () => {
    const harness = createRelationGridHarness({ failTargetTablesMessage: '连接已断开' });
    cleanups.push(harness.cleanup);
    await flushMicrotasks();

    harness.host
      .querySelector<HTMLElement>('.base-grid__cell[data-row-id="r1"][data-column-id="c1"]')!
      .dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await flushMicrotasks();
    const searchInput = document.body.querySelector<HTMLInputElement>(
      'input[data-relation-search="true"], [data-relation-search="true"] input'
    );
    searchInput!.value = '全新客户';
    searchInput!.dispatchEvent(new Event('input', { bubbles: true }));
    await flushMicrotasks();

    const alert = document.body.querySelector('[data-editor-type="relation"] [role="alert"]');
    expect(alert?.textContent).toContain('连接已断开');
    expect(document.body.querySelector('[data-relation-create-row="true"]')).toBeNull();
    expect(document.body.textContent).not.toContain('tbl_customers');
  });

  // 搜目标记录出错时照实说原因，不能显示成“没有匹配的目标记录”让人以为表里没有。
  it('reports a failure to search target records instead of saying nothing matches', async () => {
    const harness = createRelationGridHarness({ failSearchMessage: '目标表读取超时' });
    cleanups.push(harness.cleanup);
    await flushMicrotasks();

    harness.host
      .querySelector<HTMLElement>('.base-grid__cell[data-row-id="r1"][data-column-id="c1"]')!
      .dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await flushMicrotasks();

    const alert = document.body.querySelector('[data-editor-type="relation"] [role="alert"]');
    expect(alert?.textContent).toContain('读取目标记录失败');
    expect(alert?.textContent).toContain('目标表读取超时');
    expect(document.body.textContent).not.toContain('没有匹配的目标记录');
  });
});

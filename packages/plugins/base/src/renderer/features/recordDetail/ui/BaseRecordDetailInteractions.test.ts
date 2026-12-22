// @vitest-environment jsdom
import { hideNotice, showNotice } from '../../../shared/testkit/workspaceNotifications';
import { readRowsByQuery } from '../../rowWindowTransport/queryRowReader';
import type { JsonValue } from '@app/schemas';
import { SHARED_COMPONENT_LOCALIZATION_PORT_KEY } from '@linnya/renderer-ui/localization';
import type {
  BaseGridOperations,
  BaseRowHistory,
  BaseRowWindowSource,
  BaseWindowRow,
} from '@plugin/base/shared';
import { createApp, h, nextTick, ref } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BaseGridColumn, BaseGridTableSource, GridRecordActionId } from '../../grid';
import BaseRecordDetailPanel from './BaseRecordDetailPanel.vue';

const navigationPort = vi.hoisted(() => vi.fn());
vi.mock('@plugin/renderer/workspaceNavigation', () => ({ getWorkspaceNavigationPort: navigationPort }));

/**
 * 记录详情面板的核心交互：标题原位编辑、浮层与面板的 Esc 层级、点外部提交、
 * “更多”菜单复用网格行动作、被引用分区出现条件、只有标题列时的空态与空字段占位。
 * 面板单独挂载，数据源只记录写入，不依赖网格。
 */

interface WriteRecord {
  readonly rowId: string;
  readonly columnId: string;
  readonly value: JsonValue;
}

interface FixtureOptions {
  readonly rows: readonly BaseWindowRow[];
  readonly backlinks?: 'none' | 'empty' | 'one';
  readonly withColumnOperations?: boolean;
  readonly operations?: BaseGridOperations;
  readonly history?: BaseRowHistory;
}

function createSource(options: FixtureOptions): {
  readonly source: BaseRowWindowSource;
  readonly writes: WriteRecord[];
} {
  const rows = options.rows.map(r => ({ ...r, cells: { ...r.cells } }));
  const writes: WriteRecord[] = [];
  const backlinks = options.backlinks ?? 'none';
  const history = options.history;
  const source: BaseRowWindowSource = {
    async readWindow(req) {
      const start = req.window.kind === 'range' ? req.window.start : 0;
      return {
        start,
        rows: rows.slice(start, start + req.window.limit),
        nextCursor: null,
      };
    },
    async count() {
      return rows.length;
    },
    async locate(_q, rowId) {
      const idx = rows.findIndex(r => r.rowId === rowId);
      return idx >= 0 ? idx : null;
    },
    subscribe() {
      return () => {};
    },
    async writeCell(req) {
      const row = rows.find(r => r.rowId === req.rowId);
      if (!row) return { ok: false, code: 'not_found', message: 'not found' };
      row.version += 1;
      row.cells = { ...row.cells, [req.columnId]: req.value };
      writes.push({ rowId: req.rowId, columnId: req.columnId, value: req.value });
      return { ok: true, result: { rowId: row.rowId, columnId: req.columnId, version: row.version } };
    },
    ...(backlinks === 'none'
      ? {}
      : {
          async readBacklinks() {
            return backlinks === 'one' ? [{ id: 'r1', fieldId: 'c_rel' }] : [];
          },
        }),
    ...(options.withColumnOperations
      ? {
          columnOperations: {
            createMany: async () => ({ ok: false, code: 'unsupported', message: '此数据源不支持批量建列。' }),
            listTags: async () => [],
            previewType: async () => ({ ok: false, code: 'unsupported', message: 'stub' }),
            apply: async () => ({
              ok: true,
              result: { columnId: 'c_new', revision: 2, changeId: null },
            }),
          },
        }
      : {}),
    ...(options.operations ? { operations: options.operations } : {}),
    ...(history ? { readHistory: vi.fn(async () => history) } : {}),
  };
  return { source, writes };
}

interface MountOptions {
  readonly table: BaseGridTableSource;
  readonly columns: readonly BaseGridColumn[];
  readonly viewName?: string;
  /** 第一条记录的标题，出现即表示记录已读到。 */
  readonly readyTitle?: string;
  readonly runRecordAction?: (
    record: { readonly rowId: string; readonly version: number },
    action: GridRecordActionId
  ) => Promise<string | null>;
}

const mounted: { unmount: () => void; host: HTMLElement }[] = [];

afterEach(() => {
  for (const m of mounted.splice(0)) {
    m.unmount();
    m.host.remove();
  }
  vi.restoreAllMocks();
});

async function mountPanel(options: MountOptions) {
  const openRowId = ref<string | null>('r0');
  const addColumnAnchors: HTMLElement[] = [];
  const host = document.createElement('div');
  document.body.appendChild(host);
  // 面板外的可聚焦元素，模拟焦点在表格里的情形。
  const outside = document.createElement('button');
  outside.textContent = 'grid cell';
  document.body.appendChild(outside);
  const app = createApp({
    render: () =>
      h(BaseRecordDetailPanel, {
        table: options.table,
        tableRows: readRowsByQuery(options.table.source),
        rowId: openRowId.value,
        columns: options.columns,
        titleColumnId: 'c0',
        viewName: options.viewName,
        runRecordAction: options.runRecordAction,
        onClose: () => {
          openRowId.value = null;
        },
        onSelectRow: (id: string) => {
          openRowId.value = id;
        },
        onAddColumn: (anchor: HTMLElement) => {
          addColumnAnchors.push(anchor);
        },
      }),
  });
  app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
    message: (_key, fallback) => fallback,
  });
  app.mount(host);
  mounted.push({
    unmount: () => {
      app.unmount();
      outside.remove();
    },
    host,
  });
  await vi.waitFor(() => {
    expect(host.querySelector('[data-detail-title="true"]')?.textContent?.trim()).toBe(
      options.readyTitle ?? '章节审校'
    );
  });
  return { host, openRowId, addColumnAnchors, outside };
}

function pressEscape(target: EventTarget): void {
  target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
}

const TAGS_COLUMN: BaseGridColumn = {
  id: 'c_tags',
  label: '标签',
  type: 'multi_select',
  width: 160,
  options: [
    { id: 'opt_a', name: '紧急' },
    { id: 'opt_b', name: '复核' },
  ],
};

const MULTI_COLUMNS: readonly BaseGridColumn[] = [
  { id: 'c0', label: '任务标题', type: 'text', width: 180 },
  { id: 'c_note', label: '备注', type: 'text', width: 160 },
  TAGS_COLUMN,
];

const MULTI_ROWS: readonly BaseWindowRow[] = [
  { rowId: 'r0', version: 1, cells: { c0: '章节审校', c_note: null, c_tags: null } },
  { rowId: 'r1', version: 1, cells: { c0: '下游任务', c_note: '已有内容', c_tags: null } },
];

function tableFor(source: BaseRowWindowSource, columns: readonly BaseGridColumn[]): BaseGridTableSource {
  return {
    source,
    containerId: 'tbl_detail',
    columnIds: columns.map(c => c.id),
    sorts: [],
  };
}

describe('记录详情面板交互', () => {
  it('位置行说明视图名与第几条；空字段显示“未填写”占位', async () => {
    const { source } = createSource({ rows: MULTI_ROWS });
    const { host } = await mountPanel({
      table: tableFor(source, MULTI_COLUMNS),
      columns: MULTI_COLUMNS,
      viewName: '全部任务',
    });
    await vi.waitFor(() => {
      expect(host.querySelector('[data-detail-position="true"]')?.textContent?.trim()).toBe(
        '全部任务 · 第 1 / 2 条'
      );
    });
    const emptyNote = host.querySelector('[data-detail-field-id="c_note"] [data-detail-field-empty="true"]');
    expect(emptyNote?.textContent?.trim()).toBe('未填写');
  });

  it('标题原位编辑：复用共享多行 InlineTextInput，Enter 提交，Shift+Enter 不换行不提交，Esc 取消且焦点回到标题', async () => {
    const { source, writes } = createSource({ rows: MULTI_ROWS });
    const { host, openRowId } = await mountPanel({
      table: tableFor(source, MULTI_COLUMNS),
      columns: MULTI_COLUMNS,
    });

    const trigger = host.querySelector<HTMLElement>('[data-detail-title-trigger="true"]')!;
    expect(trigger.getAttribute('aria-label')).toContain('章节审校');
    trigger.click();
    await nextTick();
    const input = host.querySelector<HTMLTextAreaElement>(
      '[data-detail-title="true"] [data-detail-title-editor="true"]'
    )!;
    expect(input).not.toBeNull();
    expect(input.tagName).toBe('TEXTAREA');
    expect(input.classList.contains('linnya-inline-input')).toBe(true);
    expect(input.classList.contains('linnya-inline-input--multiline')).toBe(true);
    expect(input.value).toBe('章节审校');

    // Shift+Enter 既不换行也不提交。
    const shiftEnter = new KeyboardEvent('keydown', {
      key: 'Enter',
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    input.dispatchEvent(shiftEnter);
    expect(shiftEnter.defaultPrevented).toBe(true);
    expect(writes).toHaveLength(0);
    expect(host.querySelector('[data-detail-title-editor="true"]')).not.toBeNull();

    // Esc 取消：不写入，面板保持打开，焦点回到标题触发器。
    input.value = '不要保存';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    pressEscape(input);
    await vi.waitFor(() => {
      expect(host.querySelector('[data-detail-title-trigger="true"]')).not.toBeNull();
    });
    expect(writes).toHaveLength(0);
    expect(openRowId.value).toBe('r0');
    expect(document.activeElement).toBe(host.querySelector('[data-detail-title-trigger="true"]'));

    // 再次进入，Enter 提交新标题。
    host.querySelector<HTMLElement>('[data-detail-title-trigger="true"]')!.click();
    await nextTick();
    const input2 = host.querySelector<HTMLTextAreaElement>(
      '[data-detail-title="true"] [data-detail-title-editor="true"]'
    )!;
    input2.value = '章节终审';
    input2.dispatchEvent(new Event('input', { bubbles: true }));
    input2.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await vi.waitFor(() => {
      expect(writes).toContainEqual({ rowId: 'r0', columnId: 'c0', value: '章节终审' });
    });
    expect(openRowId.value).toBe('r0');
  });

  it('字段浮层：Esc 只关浮层不关面板；点外部提交草稿；焦点在面板外时 Esc 不关面板', async () => {
    const { source, writes } = createSource({ rows: MULTI_ROWS });
    const { host, openRowId, outside } = await mountPanel({
      table: tableFor(source, MULTI_COLUMNS),
      columns: MULTI_COLUMNS,
    });

    const openTagsPopover = async (): Promise<HTMLElement> => {
      host.querySelector<HTMLElement>('[data-detail-value-trigger="c_tags"]')!.click();
      await vi.waitFor(() => {
        expect(document.querySelector('[data-detail-floating-editor="true"]')).not.toBeNull();
      });
      return document.querySelector<HTMLElement>('[data-detail-floating-editor="true"]')!;
    };

    // 1. 浮层里按 Esc：只关浮层，面板仍开着，也不写入。
    const popover = await openTagsPopover();
    pressEscape(popover.querySelector('[data-choice-search="true"]') ?? popover);
    await vi.waitFor(() => {
      expect(document.querySelector('[data-detail-floating-editor="true"]')).toBeNull();
    });
    expect(openRowId.value).toBe('r0');
    expect(writes).toHaveLength(0);

    // 2. 多选勾两项后点浮层外部：草稿被提交，而不是丢掉。
    const popover2 = await openTagsPopover();
    popover2.querySelector<HTMLElement>('[data-option-id="opt_a"]')!.click();
    await nextTick();
    document
      .querySelector<HTMLElement>('[data-detail-floating-editor="true"] [data-option-id="opt_b"]')!
      .click();
    await nextTick();
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    await vi.waitFor(() => {
      expect(writes).toContainEqual({ rowId: 'r0', columnId: 'c_tags', value: ['opt_a', 'opt_b'] });
    });
    expect(openRowId.value).toBe('r0');

    // 3. 焦点在面板外（例如表格单元格）时按 Esc，不关详情。
    outside.focus();
    pressEscape(outside);
    await nextTick();
    expect(openRowId.value).toBe('r0');

    // 4. 焦点在面板里按 Esc，关闭详情。
    host.querySelector<HTMLElement>('[data-record-detail-panel="true"]')!.focus();
    pressEscape(host.querySelector('[data-record-detail-panel="true"]')!);
    await vi.waitFor(() => {
      expect(openRowId.value).toBeNull();
    });
  });

  it('双击当前的星只清空一次，不会再落到“未填写”上打开编辑框', async () => {
    const columns: readonly BaseGridColumn[] = [
      MULTI_COLUMNS[0],
      { id: 'c_score', label: '评分', type: 'rating', width: 140 },
    ];
    const { source, writes } = createSource({
      rows: [{ rowId: 'r0', version: 1, cells: { c0: '章节审校', c_score: 3 } }],
    });
    const { host } = await mountPanel({ table: tableFor(source, columns), columns });
    const field = () => host.querySelector<HTMLElement>('[data-detail-value-trigger="c_score"]')!;
    host
      .querySelector('[data-rating-star="3"]')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    await vi.waitFor(() => expect(field().querySelector('[data-detail-field-empty="true"]')).not.toBeNull());
    field()
      .querySelector('[data-detail-field-empty="true"]')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
    await nextTick();
    expect(field().querySelector('input')).toBeNull();
    expect(writes).toEqual([{ rowId: 'r0', columnId: 'c_score', value: null }]);
  });

  it('“更多”菜单执行与网格行菜单相同的记录动作，并打开新出现的记录', async () => {
    const operations: BaseGridOperations = {
      addRow: async () => ({ ok: true, result: { rowId: 'r_new', version: 1 } }),
      duplicateRow: async () => ({ ok: true, result: { rowId: 'r_copy', version: 1 } }),
      deleteRow: async () => ({ ok: true, result: { rowId: 'r0', version: 2 } }),
      moveRow: async () => ({ ok: false, code: 'unsupported', message: 'stub' }),
      writeCells: async () => ({ ok: false, code: 'unsupported', message: 'stub', cells: [] }),
      saveViewColumns: async () => ({ ok: true, result: { viewId: 'v1', revision: 2 } }),
    };
    const { source } = createSource({ rows: MULTI_ROWS, operations });
    const calls: { readonly rowId: string; readonly action: GridRecordActionId }[] = [];
    const runRecordAction = async (
      record: { readonly rowId: string; readonly version: number },
      action: GridRecordActionId
    ): Promise<string | null> => {
      calls.push({ rowId: record.rowId, action });
      return action === 'duplicate' ? 'r1' : null;
    };
    const { host, openRowId } = await mountPanel({
      table: tableFor(source, MULTI_COLUMNS),
      columns: MULTI_COLUMNS,
      runRecordAction,
    });

    const moreBtn = host.querySelector<HTMLButtonElement>('[data-detail-more="true"]')!;
    expect(moreBtn).not.toBeNull();
    moreBtn.click();
    await vi.waitFor(() => {
      expect(document.querySelector('[data-row-menu-panel="true"] [role="menu"]')).not.toBeNull();
    });
    const items = Array.from(
      document.querySelectorAll<HTMLElement>('[data-row-menu-panel="true"] [role="menuitem"]')
    );
    // 详情里不再出现“打开详情”，只有复制、在下方新建、移入回收站。
    expect(items).toHaveLength(3);
    items[0]!.click();
    await vi.waitFor(() => {
      expect(calls).toEqual([{ rowId: 'r0', action: 'duplicate' }]);
      expect(openRowId.value).toBe('r1');
    });
  });

  it('不提供记录动作时不显示“更多”', async () => {
    const { source } = createSource({ rows: MULTI_ROWS });
    const { host } = await mountPanel({ table: tableFor(source, MULTI_COLUMNS), columns: MULTI_COLUMNS });
    expect(host.querySelector('[data-detail-more="true"]')).toBeNull();
  });

  it('被引用分区：数据源不支持或数量为 0 时不显示，有引用时显示数量', async () => {
    const unsupported = createSource({ rows: MULTI_ROWS, backlinks: 'none' });
    const a = await mountPanel({
      table: tableFor(unsupported.source, MULTI_COLUMNS),
      columns: MULTI_COLUMNS,
    });
    await nextTick();
    expect(a.host.querySelector('[data-detail-section="backlinks"]')).toBeNull();

    const empty = createSource({ rows: MULTI_ROWS, backlinks: 'empty' });
    const b = await mountPanel({ table: tableFor(empty.source, MULTI_COLUMNS), columns: MULTI_COLUMNS });
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(b.host.querySelector('[data-detail-section="backlinks"]')).toBeNull();

    const one = createSource({ rows: MULTI_ROWS, backlinks: 'one' });
    const c = await mountPanel({ table: tableFor(one.source, MULTI_COLUMNS), columns: MULTI_COLUMNS });
    await vi.waitFor(() => {
      expect(
        c.host.querySelector('[data-detail-section="backlinks"] [data-detail-backlinks-count="true"]')
          ?.textContent?.trim()
      ).toBe('1');
    });
  });

  it('改动记录：倒序显示谁把哪列从什么改成什么；“恢复这个值”带当前版本写回旧值并重读记录', async () => {
    const actor = { kind: 'user', name: null, conversationId: null } as const;
    const history: BaseRowHistory = {
      projectId: 'p1',
      truncated: true,
      entries: [
        {
          entryId: 3,
          at: Date.now(),
          action: 'set_props',
          actor: { kind: 'agent', name: '设定 Agent', conversationId: 'conv-1' },
          columnIds: ['c_note', 'c_tags'],
          changes: [
            { columnId: 'c_note', label: '备注', beforeText: '旧备注', afterText: '', before: '旧备注', restorable: true },
            { columnId: 'c_tags', label: '标签', beforeText: '（已不适用的旧值）', afterText: '紧急', before: ['gone'], restorable: false },
          ],
        },
        { entryId: 1, at: Date.now(), action: 'create', actor, columnIds: [], changes: [] },
      ],
    };
    const { source, writes } = createSource({ rows: MULTI_ROWS, history });
    const { host } = await mountPanel({ table: tableFor(source, MULTI_COLUMNS), columns: MULTI_COLUMNS });
    await vi.waitFor(() => {
      expect(host.querySelectorAll('[data-detail-history-entry="true"]')).toHaveLength(2);
    });
    const [latest, first] = host.querySelectorAll('[data-detail-history-entry="true"]');
    expect(latest.textContent).toContain('设定 Agent');
    expect(latest.querySelector('[data-detail-history-conversation="true"]')).not.toBeNull();
    expect(latest.querySelector('[data-detail-history-change="c_note"]')?.textContent).toMatch(/旧备注\s*→\s*未填写/);
    // 旧值已不合当前列定义时不给恢复。
    expect(latest.querySelector('[data-detail-history-change="c_tags"] [data-detail-history-restore="true"]')).toBeNull();
    expect(first.querySelector('[data-detail-history-summary="true"]')?.textContent?.trim()).toBe('新建了此记录');
    expect(host.querySelector('[data-detail-history-truncated="true"]')).not.toBeNull();

    latest.querySelector<HTMLButtonElement>('[data-detail-history-change="c_note"] [data-detail-history-restore="true"]')!.click();
    await vi.waitFor(() => {
      expect(writes).toEqual([{ rowId: 'r0', columnId: 'c_note', value: '旧备注' }]);
    });
    // 写入成功后行版本变了，改动记录随之重读。
    await vi.waitFor(() => {
      expect(source.readHistory).toHaveBeenCalledTimes(2);
    });
  });

  it('换到另一条：不论哪一项先读完，标题、被引用和改动记录都一起换，中途不空也不混', async () => {
    const historyOf = (rowId: string): BaseRowHistory => ({
      projectId: 'p1',
      truncated: false,
      entries: [
        {
          entryId: 1,
          at: Date.now(),
          action: 'create',
          actor: { kind: 'agent', name: `${rowId} 的作者`, conversationId: null },
          columnIds: [],
          changes: [],
        },
      ],
    });
    const { source } = createSource({ rows: MULTI_ROWS });
    // 每一项读取都由用例放行，逐一排出“谁先到”的次序。
    const gates = new Map<string, () => void>();
    let gated = false;
    const pass = (name: string) =>
      gated ? new Promise<void>(resolve => gates.set(name, resolve)) : Promise.resolve();
    const controlled: BaseRowWindowSource = {
      ...source,
      async readWindow(input) {
        await pass('record');
        return source.readWindow(input);
      },
      async readHistory(_containerId, rowId) {
        await pass('history');
        return historyOf(rowId);
      },
      async readBacklinks(_containerId, rowId) {
        await pass('backlinks');
        return [
          {
            id: `from_${rowId}`,
            fieldId: 'c_rel',
            source: {
              projectId: 'p1',
              containerId: 'other',
              rowId: `from_${rowId}`,
              tableName: '来源表',
              rowTitle: `引用 ${rowId}`,
              staleSince: null,
            },
          },
        ];
      },
    };
    const { host, openRowId } = await mountPanel({
      table: tableFor(controlled, MULTI_COLUMNS),
      columns: MULTI_COLUMNS,
    });
    const shown = () =>
      [
        host.querySelector('[data-detail-title="true"]')?.textContent?.trim(),
        host.querySelector('[data-detail-section="backlinks"]')?.textContent?.match(/引用 r\d/)?.[0],
        host.querySelector('[data-detail-section="history"]')?.textContent?.match(/r\d 的作者/)?.[0],
      ].join(' / ');
    const pages: Record<string, string> = {
      r0: '章节审校 / 引用 r0 / r0 的作者',
      r1: '下游任务 / 引用 r1 / r1 的作者',
    };
    await vi.waitFor(() => expect(shown()).toBe(pages.r0));

    gated = true;
    for (const [from, to, order] of [
      ['r0', 'r1', ['record', 'backlinks', 'history']],
      ['r1', 'r0', ['history', 'backlinks', 'record']],
    ] as const) {
      gates.clear();
      openRowId.value = to;
      await vi.waitFor(() => expect(gates.size).toBe(3));
      expect(shown()).toBe(pages[from]);
      for (const name of order.slice(0, 2)) {
        gates.get(name)?.();
        await new Promise(resolve => globalThis.setTimeout(resolve, 5));
        expect(shown()).toBe(pages[from]);
      }
      gates.get(order[2])?.();
      await vi.waitFor(() => expect(shown()).toBe(pages[to]));
    }
  });

  it('打不开来源记录或对话时说明原因；没有宿主的独立页面不响应', async () => {
    const entry = {
      entryId: 1,
      at: Date.now(),
      action: 'set_props',
      actor: { kind: 'agent', name: '设定 Agent', conversationId: 'conv-1' },
      columnIds: [],
      changes: [],
    } as const;
    const { source } = createSource({
      rows: MULTI_ROWS,
      history: { projectId: 'p1', truncated: false, entries: [entry] },
    });
    const withBacklink: BaseRowWindowSource = {
      ...source,
      readBacklinks: async () => [
        {
          id: 'r_ext',
          fieldId: 'c_rel',
          fieldLabel: '依据',
          source: {
            projectId: 'p1',
            containerId: 'tbl_src',
            rowId: 'r_ext',
            tableName: '分镜表',
            rowTitle: '第 1 场',
            staleSince: null,
          },
        },
      ],
    };
    const { host } = await mountPanel({
      table: tableFor(withBacklink, MULTI_COLUMNS),
      columns: MULTI_COLUMNS,
    });
    const click = async (selector: string) => {
      const el = await vi.waitFor(() => {
        const found = host.querySelector<HTMLElement>(selector);
        if (!found) throw new Error(selector);
        return found;
      });
      el.click();
      await nextTick();
      await nextTick();
    };
    navigationPort.mockImplementation(() => {
      throw new Error('port has not been registered');
    });
    await click('[data-detail-backlink-row="r_ext"]');
    await click('[data-detail-history-conversation="true"]');
    expect(showNotice).not.toHaveBeenCalled();

    const reject = async () => {
      throw new Error('文档已移入回收站');
    };
    navigationPort.mockReset();
    navigationPort.mockReturnValue({ openDocumentTarget: reject, openConversation: reject });
    await click('[data-detail-backlink-row="r_ext"]');
    expect(showNotice).toHaveBeenLastCalledWith('打开来源记录失败：文档已移入回收站', 'error', expect.anything());
    await click('[data-detail-history-conversation="true"]');
    expect(showNotice).toHaveBeenLastCalledWith('打开对话失败：文档已移入回收站', 'error', expect.anything());
    const failed = showNotice.mock.lastCall?.[2]?.recoveryKey;
    // 等待时又点了别处：没有到达，上次失败的提示还在；真的打开了才收起。
    navigationPort.mockReturnValue({ openDocumentTarget: reject, openConversation: async () => false });
    await click('[data-detail-history-conversation="true"]');
    expect(hideNotice).not.toHaveBeenCalledWith(failed);
    navigationPort.mockReturnValue({ openDocumentTarget: reject, openConversation: async () => true });
    await click('[data-detail-history-conversation="true"]');
    expect(hideNotice).toHaveBeenLastCalledWith(failed);
  });

  it.each([
    { where: '标题', columnId: 'c0', typed: '样稿二' },
    { where: '文字原位编辑', columnId: 'c_note', typed: 'A-02' },
    { where: '日期浮层', columnId: 'c_date', typed: '2026-12-02' },
  ])('$where 的值已被占用：打开筛选外的占用记录，改掉后回来接着提交原来的输入', async ({ columnId, typed }) => {
    const columns: readonly BaseGridColumn[] = [
      { id: 'c0', label: '标题', type: 'text', width: 180 },
      { id: 'c_note', label: '编号', type: 'text', width: 160 },
      { id: 'c_date', label: '日期', type: 'date', width: 160 },
    ];
    const taken = { c0: '样稿二', c_note: 'A-02', c_date: '2026-12-02' };
    const { source } = createSource({
      rows: [
        { rowId: 'r0', version: 1, cells: { c0: '章节审校', c_note: 'A-01', c_date: '2026-12-01' } },
        { rowId: 'r_taken', version: 1, cells: taken },
      ],
    });
    const everyRow = { containerId: 'tbl_detail', columnIds: ['c0'], sorts: [], window: { kind: 'range', start: 0, limit: 9 } } as const;
    let removed = false;
    // 当前视图只筛出第一条；按全表读时两条都在。
    const inView = (query: { readonly filter?: unknown }) => query.filter !== undefined;
    const guarded: BaseRowWindowSource = {
      ...source,
      count: async query => (inView(query) ? 1 : source.count(query)),
      locate: async (query, rowId) =>
        rowId === 'r_taken' && (removed || inView(query)) ? null : source.locate(query, rowId),
      async writeCell(request) {
        const { rows } = await source.readWindow(everyRow);
        const holder = rows.find(r => r.rowId !== request.rowId && r.cells[request.columnId] === request.value);
        return holder
          ? {
              ok: false,
              code: 'unique_conflict',
              message: '值重复',
              conflict: { rowId: holder.rowId, title: '样稿二' },
            }
          : source.writeCell(request);
      },
    };
    const { host, openRowId } = await mountPanel({
      table: { ...tableFor(guarded, columns), filter: { kind: 'all', terms: [] } },
      columns,
    });
    const find = (selector: string) =>
      vi.waitFor(() => {
        const el = document.querySelector<HTMLElement>(selector);
        if (!el) throw new Error(selector);
        return el;
      });
    const trigger =
      columnId === 'c0' ? '[data-detail-title-trigger="true"]' : `[data-detail-value-trigger="${columnId}"]`;
    const editor =
      columnId === 'c_date'
        ? '[data-detail-floating-editor="true"] input'
        : columnId === 'c0'
          ? '[data-detail-title-editor="true"]'
          : `${trigger} input, ${trigger} textarea`;
    const input = async () => {
      const el = await find(editor);
      if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) throw new Error('不是输入框');
      return el;
    };
    const enter = async (value: string) => {
      const el = await input();
      el.value = value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      await nextTick();
      el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    };

    (await find(trigger)).click();
    await enter(typed);
    const open = () => find('[data-open-unique-conflict="true"]').then(el => el.click());

    // 占用记录刚被移走：说明原因，留在原处，输入还在。
    removed = true;
    await open();
    await vi.waitFor(() =>
      expect(showNotice).toHaveBeenLastCalledWith(
        '打开记录失败：未找到该记录，记录可能已删除。',
        'error',
        expect.anything()
      )
    );
    expect(openRowId.value).toBe('r0');
    expect((await input()).value).toBe(typed);

    removed = false;
    await open();
    await vi.waitFor(() => expect(host.querySelector('[data-detail-title="true"]')?.textContent?.trim()).toBe('样稿二'));
    expect(openRowId.value).toBe('r_taken');
    expect(document.querySelector(editor)).toBeNull();
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(host.querySelector('[data-record-detail-panel="true"]'))
    );

    // 在占用记录上换一个值，再回到原来那条。
    (await find(trigger)).click();
    await enter(columnId === 'c_date' ? '2026-12-09' : '改过的值');
    await vi.waitFor(() => expect(document.querySelector(editor)).toBeNull());
    openRowId.value = 'r0';
    expect((await input()).value).toBe(typed);
    expect(await find('[data-open-unique-conflict="true"]')).toBeTruthy();
    (await input()).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await vi.waitFor(() => expect(document.querySelector(editor)).toBeNull());
    const { rows } = await source.readWindow(everyRow);
    expect(rows.map(r => r.cells[columnId])).toEqual([typed, columnId === 'c_date' ? '2026-12-09' : '改过的值']);
  });

  it('只有标题列的表：字段区说明下一步并提供“新建列”，只读来源只给说明', async () => {
    const titleOnly: readonly BaseGridColumn[] = [{ id: 'c0', label: '名称', type: 'text', width: 180 }];
    const rows: readonly BaseWindowRow[] = [{ rowId: 'r0', version: 1, cells: { c0: '第一条' } }];

    const editable = createSource({ rows, withColumnOperations: true });
    const a = await mountPanel({
      table: tableFor(editable.source, titleOnly),
      columns: titleOnly,
      readyTitle: '第一条',
    });
    const empty = a.host.querySelector<HTMLElement>('[data-detail-fields-empty="true"]')!;
    expect(empty).not.toBeNull();
    const addBtn = empty.querySelector<HTMLButtonElement>('[data-detail-add-column="true"]')!;
    expect(addBtn.textContent).toContain('新建列');
    addBtn.click();
    await nextTick();
    expect(a.addColumnAnchors).toEqual([addBtn]);

    const readonly = createSource({ rows });
    const b = await mountPanel({
      table: tableFor(readonly.source, titleOnly),
      columns: titleOnly,
      readyTitle: '第一条',
    });
    const emptyReadonly = b.host.querySelector<HTMLElement>('[data-detail-fields-empty="true"]')!;
    expect(emptyReadonly).not.toBeNull();
    expect(emptyReadonly.querySelector('[data-detail-add-column="true"]')).toBeNull();
  });

  it('左缘把手调宽：键盘调整并记到本机，关掉再打开沿用上次宽度，双击回到初始宽', async () => {
    window.localStorage.removeItem('linnya.base.recordDetail.width');
    const { source } = createSource({ rows: MULTI_ROWS });
    const table = tableFor(source, MULTI_COLUMNS);
    const first = await mountPanel({ table, columns: MULTI_COLUMNS });
    const handle = first.host.querySelector<HTMLElement>('[data-detail-resize-handle="true"]')!;
    const panel = first.host.querySelector<HTMLElement>('[data-record-detail-panel="true"]')!;
    expect(handle.getAttribute('aria-valuenow')).toBe('380');

    handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    await nextTick();
    expect(handle.getAttribute('aria-valuenow')).toBe('396');
    expect(panel.style.getPropertyValue('--base-record-detail-width')).toBe('396px');
    handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    await nextTick();
    expect(handle.getAttribute('aria-valuenow')).toBe('720');
    expect(window.localStorage.getItem('linnya.base.recordDetail.width')).toBe('720');

    const second = await mountPanel({ table, columns: MULTI_COLUMNS });
    const reopened = second.host.querySelector<HTMLElement>('[data-detail-resize-handle="true"]')!;
    expect(reopened.getAttribute('aria-valuenow')).toBe('720');
    reopened.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await nextTick();
    expect(reopened.getAttribute('aria-valuenow')).toBe('380');
    expect(window.localStorage.getItem('linnya.base.recordDetail.width')).toBe('380');
  });
});

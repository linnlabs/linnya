import { toStoredTaskOptions } from '@plugin/base/shared';
// @vitest-environment jsdom
import type { JsonValue } from '@app/schemas';
import type {
  BaseColumnMutation,
  BaseColumnOption,
  BaseRowWindowSource,
} from '@plugin/base/shared';
import { createApp, h, nextTick, ref, shallowRef, type ShallowRef } from 'vue';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { BaseGridColumn, BaseGridTableSource } from '../definitions/gridTypes';
import { resolveOptionColorTokens } from '../functions/cellValueParsing';
import {
  OPTION_COLOR_LABEL_KEYS,
  createDefaultStatusOptionDrafts,
  findRemovedExistingOptions,
  type EditableColumnOptionDraft,
  hasMatchingOptionName,
  pickNextOptionColor,
  type GridOptionColor,
} from '../functions/gridColumnMenu';
import BaseGrid from './BaseGrid.vue';
import BaseGridColumnDialogs from './BaseGridColumnDialogs.vue';
import BaseGridNewColumnPopover, {
  type BaseGridCreateColumnSubmitPayload,
} from './BaseGridNewColumnPopover.vue';
import BaseGridViewToolbar from './BaseGridViewToolbar.vue';

function createInteractiveChoiceSource(options: {
  readonly columnsRef: ShallowRef<readonly BaseGridColumn[]>;
  readonly deferredColumnSync?: boolean;
}) {
  const rows: Array<{
    rowId: string;
    version: number;
    cells: Record<string, JsonValue | undefined>;
  }> = [
    {
      rowId: 'r1',
      version: 1,
      cells: { c_title: '首条记录', c_status: 'st_todo', c_tags: ['tg_1'] },
    },
  ];
  let layoutRevision = 1;
  let optionSeq = 10;
  const appliedMutations: BaseColumnMutation[] = [];
  const writtenCells: Array<{ readonly rowId: string; readonly columnId: string; readonly value: unknown }> = [];

  const source: BaseRowWindowSource = {
    layoutTarget: { viewId: 'v1', expectedLayoutRevision: 1 },
    async count() {
      return rows.length;
    },
    async readWindow() {
      return {
        start: 0,
        rows: rows.map(r => ({ ...r, cells: { ...r.cells } })),
        totalCount: rows.length,
        hasNext: false,
        nextCursor: null,
      };
    },
    async locate(_q, rowId) {
      const idx = rows.findIndex(r => r.rowId === rowId);
      return idx >= 0 ? idx : null;
    },
    subscribe() {
      return () => undefined;
    },
    async writeCell(req) {
      const row = rows.find(r => r.rowId === req.rowId);
      if (!row) return { ok: false, code: 'not_found', message: 'missing' };
      row.cells[req.columnId] = req.value;
      row.version += 1;
      writtenCells.push({ rowId: req.rowId, columnId: req.columnId, value: req.value });
      return { ok: true, result: { rowId: req.rowId, columnId: req.columnId, version: row.version } };
    },
    columnOperations: {
      createMany: async () => ({ ok: false, code: 'unsupported', message: '此数据源不支持批量建列。' }),
      async listTags() {
        return [{ id: 'tag_1', name: '主标签' }];
      },
      async previewType() {
        return { ok: false, code: 'unsupported', message: 'unsupported' };
      },
      async apply(mutation) {
        appliedMutations.push(mutation);
        layoutRevision += 1;
        if (mutation.kind === 'options') {
          const assigned: BaseColumnOption[] = toStoredTaskOptions(mutation.options).options.map(opt =>
            opt.id ? opt : { ...opt, id: `opt_new_${++optionSeq}` }
          );
          const syncColumns = () => {
            options.columnsRef.value = options.columnsRef.value.map(col =>
              col.id === mutation.columnId ? { ...col, options: assigned } : col
            );
          };
          if (options.deferredColumnSync) {
            // 模拟正式页 BaseTable 在编辑会话关闭后异步重读布局。
            queueMicrotask(() => {
              queueMicrotask(syncColumns);
            });
          } else {
            syncColumns();
          }
          return {
            ok: true,
            result: { columnId: mutation.columnId, revision: layoutRevision, changeId: 'chg_1' },
          };
        }
        return {
          ok: true,
          result: { columnId: 'c_status', revision: layoutRevision, changeId: null },
        };
      },
    },
  };

  const table: BaseGridTableSource = {
    containerId: 'tbl_opt_ux',
    source,
    columnIds: ['c_title', 'c_status', 'c_tags'],
    sorts: [],
  };

  return { table, rows, appliedMutations, writtenCells };
}


// 列类型下拉打开时会把高亮项滚到可见，jsdom 不实现滚动；这里只验证选择与焦点。
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
});
afterAll(() => {
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
});
describe('option UX helpers', () => {
  it('auto-cycles unused colors, prefills 3 status options, detects removed existing options, and folds option names', () => {
    expect(pickNextOptionColor([])).toBe('blue');
    expect(pickNextOptionColor(['blue'])).toBe('green');
    expect(pickNextOptionColor(['blue', 'green', 'orange'])).toBe('purple');

    const defaults = createDefaultStatusOptionDrafts();
    expect(defaults.map(d => ({ name: d.name, category: d.category, color: d.color }))).toEqual([
      { name: '待办', category: 'todo', color: 'gray' },
      { name: '进行中', category: 'doing', color: 'blue' },
      { name: '已完成', category: 'done', color: 'green' },
    ]);

    const original: readonly BaseColumnOption[] = [
      { id: 'st_1', name: '待办', category: 'todo', color: 'gray' },
      { id: 'st_2', name: '进行中', category: 'doing', color: 'blue' },
    ];
    const removed = findRemovedExistingOptions(original, [
      { key: 'id:st_1', id: 'st_1', name: '待办', category: 'todo', color: 'gray' },
      { key: 'new:1', name: '临时项', category: 'todo', color: 'orange' },
    ]);
    expect(removed.map(o => o.name)).toEqual(['进行中']);

    expect(hasMatchingOptionName(original, '  待办 ')).toBe(true);
    expect(hasMatchingOptionName(original, '待复核')).toBe(false);
  });
});

describe('BaseGridNewColumnPopover (modal mode) & BaseGridColumnDialogs option UX', () => {
  it('prefills status defaults in centered modal mode and emits structured options', async () => {
    const submitted: BaseGridCreateColumnSubmitPayload[] = [];
    const host = document.createElement('div');
    document.body.appendChild(host);

    const app = createApp({
      render: () =>
        h(BaseGridNewColumnPopover, {
          visible: true,
          anchorEl: null,
          initialType: 'status',
          onSubmit: (payload: BaseGridCreateColumnSubmitPayload) => {
            submitted.push(payload);
          },
        }),
    });

    try {
      app.mount(host);
      await nextTick();

      const dialog = document.querySelector<HTMLElement>('[data-column-dialog="create"]');
      expect(dialog).not.toBeNull();

      // 状态列默认预填 3 项，在多行文本框内与锚定浮层保持一致。
      const optionsTextarea = dialog?.querySelector<HTMLTextAreaElement>(
        '[data-create-col-options="true"] textarea, textarea[data-create-col-options="true"]'
      );
      expect(optionsTextarea).not.toBeNull();
      expect(optionsTextarea!.value.split('\n')).toEqual(['待办', '进行中', '已完成']);

      // 追加一项并填写列名后提交。
      optionsTextarea!.value = '待办\n进行中\n已完成\n待复核';
      optionsTextarea!.dispatchEvent(new Event('input', { bubbles: true }));
      const nameInput = dialog?.querySelector<HTMLInputElement>(
        '[data-create-col-name="true"] input, input[data-create-col-name="true"]'
      );
      if (nameInput) {
        nameInput.value = '流程状态';
        nameInput.dispatchEvent(new Event('input', { bubbles: true }));
      }
      await nextTick();

      document.querySelector<HTMLButtonElement>('[data-create-col-submit="true"]')?.click();
      await nextTick();

      expect(submitted).toHaveLength(1);
      expect(submitted[0]).toMatchObject({
        name: '流程状态',
        type: 'status',
        allowSimilar: false,
      });
      expect(submitted[0]!.options?.map(o => o.name)).toEqual(['待办', '进行中', '已完成', '待复核']);
    } finally {
      app.unmount();
      host.remove();
    }
  });

  it('lists all column types in grouped searchable picker so tail options like system columns can be clicked directly', async () => {
    const typeChanges: string[] = [];
    const host = document.createElement('div');
    document.body.appendChild(host);

    const app = createApp({
      render: () =>
        h(BaseGridNewColumnPopover, {
          visible: true,
          anchorEl: null,
          initialType: 'text',
          'onUpdate:type': (next: string) => {
            typeChanges.push(next);
          },
        }),
    });

    try {
      app.mount(host);
      await nextTick();

      const trigger = document.querySelector<HTMLButtonElement>('button[aria-label="列类型"]');
      expect(trigger).not.toBeNull();
      trigger!.click();

      // 菜单经 portal 挂到 body；“系统”组的末项修改人排在“任务”组之前，同样可以直接点
      const menu = await vi.waitFor(() => {
        const found = document.body.querySelector<HTMLElement>('[role="listbox"][aria-label="列类型"]');
        if (!found) throw new Error('列类型菜单未打开');
        return found;
      });
      const options = Array.from(menu.querySelectorAll<HTMLElement>('[role="option"]'));
      expect(options.length).toBeGreaterThanOrEqual(13);
      const taskStart = options.findIndex(item => item.textContent?.includes('任务状态'));
      options[taskStart - 1]!.click();
      await nextTick();
      expect(typeChanges).toEqual(['modified_by']);
    } finally {
      app.unmount();
      host.remove();
    }
  });

  it('warns in unified edit-column dialog when removing an existing option that cells may be using', async () => {
    const column: BaseGridColumn = {
      id: 'c_status',
      label: '状态',
      type: 'status',
      width: 120,
      options: [
        { id: 'st_1', name: '待办', category: 'todo', color: 'gray' },
        { id: 'st_2', name: '进行中', category: 'doing', color: 'blue' },
      ],
    };
    const draftsRef = ref([
      { key: 'id:st_1', id: 'st_1', name: '待办', category: 'todo' as const, color: 'gray' as const },
      { key: 'id:st_2', id: 'st_2', name: '进行中', category: 'doing' as const, color: 'blue' as const },
    ]);

    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(BaseGridColumnDialogs, {
          allColumns: [],
          dialog: {
            kind: 'edit',
            focusSection: null,
            column,
            draftName: column.label,
            allowSimilarPrompt: false,
            targetKind: column.type,
            previewLoading: false,
            preview: null,
            previewStale: false,
            drafts: draftsRef.value,
            choiceDisplay: 'symbol_text',
            multiline: false,
            decimalPlaces: null,
            useGrouping: false,
            abbreviate: false,
            relationTarget: null,
            relationChoice: null,
            ratingCap: null,
            agentEditable: true,
            unique: false,
            uniqueDuplicates: null,
            uniqueDuplicateTitles: null,
            prefix: '',
            suffix: '',
            typeSettings: {},
            busy: false,
            error: null,
          },
          onRemoveOption: (key: string) => {
            draftsRef.value = draftsRef.value.filter(d => d.key !== key);
          },
        }),
    });

    try {
      app.mount(host);
      await nextTick();

      expect(document.querySelector('[data-options-removed-warning="true"]')).toBeNull();
      const removeBtns = document.querySelectorAll<HTMLButtonElement>('[data-option-remove="true"]');
      removeBtns[1]?.click();
      await nextTick();

      const warning = document.querySelector<HTMLElement>('[data-options-removed-warning="true"]');
      expect(warning?.textContent).toContain('进行中');
      expect(warning?.textContent).toContain('清空');
    } finally {
      app.unmount();
      host.remove();
    }
  });
  it('puts the cursor in a new option name and explains that task actions still update a locked task status', async () => {
    const column: BaseGridColumn = {
      id: 'c_task',
      label: '任务状态',
      type: 'status',
      width: 120,
      taskRole: 'status',
      options: [{ id: 'st_1', name: '待办', category: 'todo', color: 'gray' }],
    };
    const draftsRef = ref<readonly EditableColumnOptionDraft[]>([
      { key: 'id:st_1', id: 'st_1', name: '待办', category: 'todo', color: 'gray' },
    ]);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(BaseGridColumnDialogs, {
          allColumns: [],
          dialog: {
            kind: 'edit',
            focusSection: null,
            column,
            draftName: column.label,
            allowSimilarPrompt: false,
            targetKind: 'task_status',
            previewLoading: false,
            preview: null,
            previewStale: false,
            drafts: draftsRef.value,
            choiceDisplay: 'symbol_text',
            multiline: false,
            decimalPlaces: null,
            useGrouping: false,
            abbreviate: false,
            relationTarget: null,
            relationChoice: null,
            ratingCap: null,
            agentEditable: false,
            unique: false,
            uniqueDuplicates: null,
            uniqueDuplicateTitles: null,
            prefix: '',
            suffix: '',
            typeSettings: {},
            busy: false,
            error: null,
          },
          // 与真实对话框一样整体替换 drafts，新行带新的 key。
          onAddOption: () => {
            draftsRef.value = [
              ...draftsRef.value,
              { key: 'new:1', name: '', category: '', color: 'blue' },
            ];
          },
        }),
    });

    try {
      app.mount(host);
      await nextTick();

      const accessSection = document.querySelector('[data-edit-section="access"]');
      expect(accessSection?.textContent).toContain('领取、交付等任务操作仍会更新任务状态');

      document.querySelector<HTMLButtonElement>('[data-option-add="true"]')?.click();
      await nextTick();
      await nextTick();

      const nameInputs = document.querySelectorAll<HTMLElement>('[data-option-name-input="true"]');
      expect(nameInputs).toHaveLength(2);
      const active = document.activeElement;
      expect(active).not.toBeNull();
      expect(nameInputs[1]?.contains(active) || nameInputs[1] === active).toBe(true);
    } finally {
      app.unmount();
      host.remove();
    }
  });
});

describe('inline option creation in BaseGrid cell editor popover', () => {
  it('creates and selects a new status option on Enter (even with async deferred layout sync)', async () => {
    if (typeof globalThis.CSS === 'undefined' || typeof globalThis.CSS.escape !== 'function') {
      Object.defineProperty(globalThis, 'CSS', {
        configurable: true,
        value: { escape: (val: string) => val },
      });
    }
    const columnsRef = shallowRef<readonly BaseGridColumn[]>([
      { id: 'c_title', label: '标题', type: 'text', width: 160 },
      {
        id: 'c_status',
        label: '状态',
        type: 'status',
        width: 140,
        options: [
          { id: 'st_todo', name: '待办', category: 'todo', color: 'gray' },
          { id: 'st_doing', name: '进行中', category: 'doing', color: 'blue' },
        ],
      },
      {
        id: 'c_tags',
        label: '标签',
        type: 'multi_select',
        width: 160,
        options: [{ id: 'tg_1', name: '重点', color: 'orange' }],
      },
    ]);

    const { table, appliedMutations, writtenCells } = createInteractiveChoiceSource({
      columnsRef,
      deferredColumnSync: true,
    });

    const host = document.createElement('div');
    host.style.width = '900px';
    host.style.height = '400px';
    document.body.appendChild(host);
    const gridRef = shallowRef<InstanceType<typeof BaseGrid> | null>(null);

    const app = createApp({
      render: () =>
        h(BaseGrid, {
          ref: gridRef,
          table,
          columns: columnsRef.value,
          rowHeight: 36,
        }),
    });

    const spies = [
      vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(400),
      vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(900),
      vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(400),
      vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(900),
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 900,
        bottom: 400,
        width: 900,
        height: 400,
        toJSON: () => ({}),
      }),
    ];
    try {
      app.mount(host);
      await nextTick();
      await new Promise(r => setTimeout(r, 30));
      await nextTick();

      // 1. 双击状态格打开选择浮层。
      const statusCell = await vi.waitFor(() => {
        const el = host.querySelector<HTMLElement>(
          '.base-grid__cell[data-row-id="r1"][data-column-id="c_status"]'
        );
        expect(el).not.toBeNull();
        return el!;
      });
      statusCell.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      await nextTick();

      const searchInput = document.querySelector<HTMLInputElement>(
        '[data-choice-search="true"] input, input[data-choice-search="true"]'
      );
      expect(searchInput).not.toBeNull();

      // 输入已存在的名称（忽略空白）不显示新建项。
      if (searchInput) {
        searchInput.value = '待办 ';
        searchInput.dispatchEvent(new Event('input', { bubbles: true }));
      }
      await nextTick();
      expect(document.querySelector('[data-choice-create-option="true"]')).toBeNull();

      // 输入不存在的名称，显示“新建选项「待验收」”，按回车即新建并选中。
      if (searchInput) {
        searchInput.value = '待验收';
        searchInput.dispatchEvent(new Event('input', { bubbles: true }));
      }
      await nextTick();
      const createItem = document.querySelector<HTMLElement>('[data-choice-create-option="true"]');
      expect(createItem?.textContent).toContain('新建选项「待验收」');

      searchInput?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await vi.waitFor(() => {
        expect(writtenCells).toHaveLength(1);
      });

      expect(appliedMutations).toHaveLength(1);
      expect(appliedMutations[0]).toMatchObject({
        kind: 'options',
        columnId: 'c_status',
      });
      const updatedStatusOpts = columnsRef.value.find(c => c.id === 'c_status')?.options ?? [];
      const createdStatus = updatedStatusOpts.find(o => o.name === '待验收');
      expect(createdStatus?.id).toBeTruthy();
      expect(createdStatus?.color).toBe('green'); // gray/blue 已占，自动取 green
      expect(createdStatus?.category).toBe('todo');
      expect(writtenCells[0]).toEqual({
        rowId: 'r1',
        columnId: 'c_status',
        value: createdStatus?.id,
      });

      // 2. 多选列：双击标签格，输入“加急”回车新建，应追加到已选列表（保留原 tg_1）！
      const tagsCell = host.querySelector<HTMLElement>(
        '.base-grid__cell[data-row-id="r1"][data-column-id="c_tags"]'
      );
      expect(tagsCell).not.toBeNull();
      tagsCell?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      await nextTick();

      const tagSearch = document.querySelector<HTMLInputElement>(
        '[data-choice-search="true"] input, input[data-choice-search="true"]'
      );
      if (tagSearch) {
        tagSearch.value = '加急';
        tagSearch.dispatchEvent(new Event('input', { bubbles: true }));
      }
      await nextTick();
      expect(document.querySelector('[data-choice-create-option="true"]')?.textContent).toContain(
        '新建选项「加急」'
      );
      tagSearch?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

      await vi.waitFor(() => {
        const updatedTags = columnsRef.value.find(c => c.id === 'c_tags')?.options ?? [];
        const createdTag = updatedTags.find(o => o.name === '加急');
        expect(createdTag?.id).toBeTruthy();
        expect(gridRef.value?.getEditSession()?.draftValue).toEqual(['tg_1', createdTag?.id]);
      });

      // 点确认提交多选结果。
      document.querySelector<HTMLButtonElement>('[data-popover-confirm="true"]')?.click();
      await vi.waitFor(() => {
        expect(writtenCells).toHaveLength(2);
      });
      const createdTagId = columnsRef.value
        .find(c => c.id === 'c_tags')
        ?.options?.find(o => o.name === '加急')?.id;
      expect(writtenCells[1]).toEqual({
        rowId: 'r1',
        columnId: 'c_tags',
        value: ['tg_1', createdTagId],
      });
    } finally {
      app.unmount();
      host.remove();
      for (const spy of spies) spy.mockRestore();
    }
  });

  it('resolves distinct host block color CSS variables with Renderer UI token fallbacks for all 15 option colors', () => {
    const allColors = Object.keys(OPTION_COLOR_LABEL_KEYS) as readonly GridOptionColor[];
    const dots = new Set<string>();
    const bgs = new Set<string>();
    for (const color of allColors) {
      const tokens = resolveOptionColorTokens(color);
      dots.add(tokens.dot);
      bgs.add(tokens.bg);
      expect(tokens.dot).toContain(`--block-text-${color}`);
      expect(tokens.bg).toContain(`--block-bg-${color}`);
      expect(tokens.dot).not.toContain('#');
      expect(tokens.bg).not.toContain('#');
    }
    expect(dots.size).toBe(allColors.length);
    expect(bgs.size).toBe(allColors.length);
    expect(resolveOptionColorTokens('brown').dot).not.toBe(resolveOptionColorTokens('orange').dot);
    expect(resolveOptionColorTokens('orange').dot).not.toBe(resolveOptionColorTokens('yellow').dot);
    expect(resolveOptionColorTokens('blue').dot).not.toBe(resolveOptionColorTokens('purple').dot);
    expect(resolveOptionColorTokens('blue').dot).not.toBe(resolveOptionColorTokens('indigo').dot);
  });

  it('keeps active filter conditions inside the filter popover and surfaces count badge on the filter button without quick chips', async () => {
    const columns: readonly BaseGridColumn[] = [
      { id: 'c0', label: '名称', type: 'text', width: 160 },
      {
        id: 'c1',
        label: '状态',
        type: 'status',
        width: 120,
        options: [{ id: 'st_1', name: '进行中', category: 'doing', color: 'blue' }],
      },
      {
        id: 'c2',
        label: '优先级',
        type: 'select',
        width: 120,
        options: [{ id: 'p_1', name: '高优', color: 'red' }],
      },
    ];
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(BaseGridViewToolbar, {
          columns,
          filter: {
            kind: 'all',
            terms: [
              { kind: 'contains', fieldId: 'c0', value: '方案' },
              { kind: 'not_empty', fieldId: 'c0' },
            ],
          },
        }),
    });
    try {
      app.mount(host);
      await nextTick();
      expect(host.querySelector('[data-toolbar-filter-strip="true"]')).toBeNull();
      expect(host.querySelector('[data-toolbar-condition-chip="true"]')).toBeNull();
      const filterBtn = host.querySelector<HTMLButtonElement>('[data-toolbar-trigger="filter"]');
      expect(filterBtn?.classList.contains('linnya-toolbar-button--active')).toBe(true);
      expect(host.querySelector('[data-toolbar-badge="filter"]')?.textContent?.trim()).toBe('2');
    } finally {
      app.unmount();
      host.remove();
    }
  });
});

import { readRowsByQuery } from '../../rowWindowTransport/queryRowReader';
// @vitest-environment jsdom
import { SHARED_COMPONENT_LOCALIZATION_PORT_KEY } from '@linnya/renderer-ui/localization';
import type { BaseRowWindowSource, BaseWindowRow } from '@plugin/base/shared';
import { createApp, h, nextTick } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import {
  BaseGrid,
  TASK_MESSAGES_EN,
  type BaseGridColumn,
  type BaseGridTableSource,
  type BaseGridTaskNoteEntry,
  type BaseGridTaskPort,
  type BaseGridTaskRowState,
  type TaskMessageKey,
} from '../../grid';
import BaseRecordDetailPanel from './BaseRecordDetailPanel.vue';

function createDetailNotesFixture(options?: {
  /** 交付后被改过的产出文档 ID。 */
  readonly changedDocumentIds?: readonly string[];
  /** 产出顺序与交付回执可以不同，文档名里也允许有顿号。 */
  readonly withOutputColumn?: boolean;
  readonly inlineNotes?: readonly BaseGridTaskNoteEntry[];
  readonly asyncNotes?: readonly BaseGridTaskNoteEntry[];
  readonly executeAction?: BaseGridTaskPort['executeAction'];
}) {
  const outputs = [
    { kind: 'document', id: 'appendix', title: '人物、设定.md' },
    { kind: 'document', id: 'chapter', title: '德全篇.md' },
  ] as const;
  const row: BaseWindowRow = {
    rowId: 'r_notes',
    version: 3,
    cells: {
      c0: '章节审校任务',
      ...(options?.withOutputColumn
        ? {
            c1: {
              kind: 'relation',
              targets: outputs.map(({ kind, id }) => ({ kind, id })),
            },
          }
        : {}),
    },
    ...(options?.withOutputColumn
      ? { presentation: { c1: { text: '人物、设定.md、德全篇.md', sortKey: null, relationItems: outputs } } }
      : {}),
  };
  const rowState: BaseGridTaskRowState = {
    rowId: 'r_notes',
    claimantLabel: null,
    claimedByOther: false,
    lastActivityAt: Date.now() - 60_000,
    actions: {
      reclaim: { visible: false, disabled: false },
      approve: { visible: true, disabled: false },
      return: { visible: true, disabled: false },
    },
    reviewOutputs: {
      documentIds: ['chapter', 'appendix'],
      changedDocumentIds: options?.changedDocumentIds ?? [],
    },
    ...(options?.inlineNotes ? { notes: options.inlineNotes } : {}),
  };
  const tasks: BaseGridTaskPort = {
    getRowState: () => rowState,
    ...(options?.asyncNotes
      ? {
          readNotes: async () => options.asyncNotes ?? [],
        }
      : {}),
    ...(options?.executeAction ? { executeAction: options.executeAction } : {}),
  };
  const source: BaseRowWindowSource = {
    async readWindow() {
      return { start: 0, rows: [row], nextCursor: null };
    },
    async count() {
      return 1;
    },
    async locate() {
      return 0;
    },
    subscribe() {
      return () => {};
    },
    async writeCell(req) {
      return {
        ok: true,
        result: { rowId: req.rowId, columnId: req.columnId, version: req.expectedVersion + 1 },
      };
    },
  };
  const columns: readonly BaseGridColumn[] = [
    { id: 'c0', label: '任务', type: 'text', width: 180 },
    ...(options?.withOutputColumn
      ? [{ id: 'c1', label: '产出', type: 'relation', width: 200 } satisfies BaseGridColumn]
      : []),
  ];
  const table: BaseGridTableSource = {
    source,
    containerId: 'tbl_detail_notes',
    columnIds: columns.map(column => column.id),
    tasks,
  };
  return { table, columns };
}

describe('BaseRecordDetailPanel task notes', () => {
  it('端口无说明记录时不显示说明区块', async () => {
    const { table, columns } = createDetailNotesFixture();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () => h(BaseRecordDetailPanel, { table, tableRows: readRowsByQuery(table.source), rowId: 'r_notes', columns, titleColumnId: 'c0' }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, { message: (_k, fb) => fb });
    try {
      app.mount(host);
      await nextTick();
      await new Promise(resolve => globalThis.setTimeout(resolve, 20));
      expect(host.querySelector('[data-detail-section="task"]')).not.toBeNull();
      expect(host.querySelector('[data-detail-task-notes="true"]')).toBeNull();
    } finally {
      app.unmount();
      host.remove();
    }
  });

  it('端口提供退回意见与交付说明时按时间倒序最多展 3 条，其余折叠并支持展开收起', async () => {
    const now = Date.now();
    const entries: readonly BaseGridTaskNoteEntry[] = [
      { id: 'n1', kind: 'submit', note: '初稿已提交', createdAt: now - 50 * 60_000, authorLabel: '写作 Agent' },
      { id: 'n5', kind: 'submit', note: '终稿已按退回意见修订完成', createdAt: now - 2 * 60_000, authorLabel: '写作 Agent' },
      { id: 'n3', kind: 'submit', note: '二稿补齐引用', createdAt: now - 20 * 60_000, authorLabel: '写作 Agent' },
      { id: 'n2', kind: 'return', note: '缺少人物关系核对', createdAt: now - 35 * 60_000, authorLabel: '审核人' },
      { id: 'n4', kind: 'return', note: '请润色结尾节奏', createdAt: now - 10 * 60_000, authorLabel: '审核人' },
    ];
    const { table, columns } = createDetailNotesFixture({ asyncNotes: entries, changedDocumentIds: ['chapter'] });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () => h(BaseRecordDetailPanel, { table, tableRows: readRowsByQuery(table.source), rowId: 'r_notes', columns, titleColumnId: 'c0' }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, { message: (_k, fb) => fb });

    try {
      app.mount(host);
      await nextTick();
      await new Promise(resolve => globalThis.setTimeout(resolve, 30));

      const itemsCollapsed = Array.from(
        host.querySelectorAll<HTMLElement>('[data-detail-task-note-item="true"]')
      );
      expect(host.textContent).toContain('交付后，产出文档有修改，请核对交付说明。');
      expect(itemsCollapsed).toHaveLength(3);
      expect(itemsCollapsed.map(el => el.dataset.detailTaskNoteKind)).toEqual([
        'submit',
        'return',
        'submit',
      ]);
      expect(itemsCollapsed[0].textContent).toContain('终稿已按退回意见修订完成');
      expect(itemsCollapsed[1].textContent).toContain('请润色结尾节奏');
      expect(itemsCollapsed[2].textContent).toContain('二稿补齐引用');

      const toggleBtn = host.querySelector<HTMLButtonElement>('[data-detail-task-notes-toggle="true"]')!;
      expect(toggleBtn).not.toBeNull();
      expect(toggleBtn.textContent).toContain('展开其余 2 条');

      // 展开全部 5 条并保持时间倒序。
      toggleBtn.click();
      await nextTick();
      const itemsExpanded = Array.from(
        host.querySelectorAll<HTMLElement>('[data-detail-task-note-item="true"]')
      );
      expect(itemsExpanded).toHaveLength(5);
      expect(itemsExpanded[3].textContent).toContain('缺少人物关系核对');
      expect(itemsExpanded[4].textContent).toContain('初稿已提交');
      expect(toggleBtn.textContent).toContain('收起历史记录');

      // 再次点击收起回最近 3 条。
      toggleBtn.click();
      await nextTick();
      expect(host.querySelectorAll('[data-detail-task-note-item="true"]')).toHaveLength(3);
    } finally {
      app.unmount();
      host.remove();
    }
  });

  async function mountDetail(fixture: ReturnType<typeof createDetailNotesFixture>) {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(BaseRecordDetailPanel, {
          titleColumnId: 'c0',
          table: fixture.table,
          tableRows: readRowsByQuery(fixture.table.source),
          rowId: 'r_notes',
          columns: fixture.columns,
        }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, { message: (_k, fb) => fb });
    app.mount(host);
    await nextTick();
    await new Promise(resolve => globalThis.setTimeout(resolve, 30));
    return {
      host,
      dispose: () => {
        app.unmount();
        host.remove();
      },
    };
  }

  it('交接说明单独成组，不混进审核记录', async () => {
    const now = Date.now();
    const view = await mountDetail(
      createDetailNotesFixture({
        asyncNotes: [
          { id: 'n1', kind: 'submit', note: '初稿已交付', createdAt: now - 30 * 60_000, authorLabel: 'Agent' },
          { id: 'n2', kind: 'release', note: '第二节还没核对引文', createdAt: now - 20 * 60_000, authorLabel: 'Agent' },
          { id: 'n3', kind: 'return', note: '补齐人物关系', createdAt: now - 10 * 60_000, authorLabel: '审核人' },
        ],
      })
    );
    try {
      const review = view.host.querySelector<HTMLElement>('[data-detail-task-notes="true"]');
      const handoff = view.host.querySelector<HTMLElement>('[data-detail-task-notes="handoff"]');
      const kinds = (group: HTMLElement | null) =>
        Array.from(group?.querySelectorAll<HTMLElement>('[data-detail-task-note-item="true"]') ?? []).map(
          el => el.dataset.detailTaskNoteKind
        );
      expect(review?.textContent).toContain('审核记录');
      expect(kinds(review)).toEqual(['return', 'submit']);
      expect(handoff?.textContent).toContain('交接说明');
      expect(kinds(handoff)).toEqual(['release']);
      expect(handoff?.textContent).toContain('第二节还没核对引文');
    } finally {
      view.dispose();
    }
  });

  it('填写意见并通过：意见随通过一起提交；不填意见也能通过', async () => {
    const executeAction = vi.fn<NonNullable<BaseGridTaskPort['executeAction']>>(async request => ({
      ok: true,
      version: request.version + 1,
    }));
    const view = await mountDetail(createDetailNotesFixture({ executeAction }));
    const click = async (selector: string) => {
      view.host.querySelector<HTMLElement>(selector)?.click();
      await nextTick();
    };
    try {
      expect(view.host.querySelector('[data-detail-task-approve-form="true"]')).toBeNull();
      await click('[data-detail-task-action="approve-with-note"]');
      expect(view.host.querySelector('[data-detail-task-approve-form="true"]')?.textContent).toContain(
        '审核意见（可选）'
      );
      // 意见表单打开时“填写意见并通过”按钮收起，退回表单也不会同时打开。
      expect(view.host.querySelector('[data-detail-task-action="approve-with-note"]')).toBeNull();

      const input = view.host.querySelector<HTMLTextAreaElement>('[data-detail-task-approve-input="true"] textarea, textarea[data-detail-task-approve-input="true"]');
      if (!input) throw new Error('没有意见输入框');
      input.value = '  引文已核对  ';
      input.dispatchEvent(new Event('input'));
      await nextTick();
      await click('[data-detail-task-approve-submit="true"]');
      await new Promise(resolve => globalThis.setTimeout(resolve, 10));
      expect(executeAction).toHaveBeenLastCalledWith(
        expect.objectContaining({ action: 'approve', note: '引文已核对' })
      );
      expect(view.host.querySelector('[data-detail-task-approve-form="true"]')).toBeNull();

      await click('[data-detail-task-action="approve-with-note"]');
      await click('[data-detail-task-approve-submit="true"]');
      await new Promise(resolve => globalThis.setTimeout(resolve, 10));
      expect(executeAction).toHaveBeenCalledTimes(2);
      expect(executeAction.mock.calls[1][0]).not.toHaveProperty('note');
    } finally {
      view.dispose();
    }
  });

  describe('交付后有修改的提示', () => {
    async function readHint(options: Parameters<typeof createDetailNotesFixture>[0]): Promise<string> {
      const { table, columns } = createDetailNotesFixture({
        inlineNotes: [{ id: 'n1', kind: 'submit', note: '初稿', createdAt: Date.now(), authorLabel: 'Agent' }],
        ...options,
      });
      const host = document.createElement('div');
      document.body.appendChild(host);
      const app = createApp({
        render: () => h(BaseRecordDetailPanel, { table, tableRows: readRowsByQuery(table.source), rowId: 'r_notes', columns, titleColumnId: 'c0' }),
      });
      app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, { message: (_k, fb) => fb });
      try {
        app.mount(host);
        await nextTick();
        await new Promise(resolve => globalThis.setTimeout(resolve, 30));
        return host.querySelector('.base-detail-task__other-banner')?.textContent?.trim() ?? '';
      } finally {
        app.unmount();
        host.remove();
      }
    }

    it('网格与详情各显示两份产出，交付后只点名改过的含顿号文档', async () => {
      const { table, columns } = createDetailNotesFixture({
        withOutputColumn: true,
        changedDocumentIds: ['appendix'],
        inlineNotes: [{ id: 'n1', kind: 'submit', note: '初稿', createdAt: Date.now() }],
      });
      const host = document.createElement('div');
      document.body.appendChild(host);
      const app = createApp({
        render: () => [
          h(BaseGrid, { table, columns }),
          h(BaseRecordDetailPanel, { table, tableRows: readRowsByQuery(table.source), rowId: 'r_notes', columns, titleColumnId: 'c0' }),
        ],
      });
      app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, { message: (_k, fb) => fb });
      const labels = (selector: string) => Array.from(
        host.querySelectorAll(`${selector} .base-grid__relation-chip-text`), el => el.textContent
      );
      try {
        vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(320);
        vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(900);
        vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(900);
        app.mount(host);
        await vi.waitFor(() => {
          const titles = ['人物、设定.md', '德全篇.md'];
          expect(labels('[role="gridcell"][data-column-id="c1"]')).toEqual(titles);
          expect(labels('[data-detail-field-id="c1"]')).toEqual(titles);
          expect(host.querySelector('.base-detail-task__other-banner')?.textContent?.trim()).toBe(
            '交付后，「人物、设定.md」有修改，请核对交付说明。'
          );
        });
      } finally {
        app.unmount();
        host.remove();
        vi.restoreAllMocks();
      }
    });

    it('两份都改了时用顿号列出全部', async () => {
      expect(
        await readHint({ withOutputColumn: true, changedDocumentIds: ['chapter', 'appendix'] })
      ).toBe('交付后，「德全篇.md」、「人物、设定.md」有修改，请核对交付说明。');
    });

    it('没有改动时不提示', async () => {
      expect(await readHint({ withOutputColumn: true, changedDocumentIds: [] })).toBe('');
    });

    it('取不到文档名时退回不带名字的说法', async () => {
      expect(await readHint({ changedDocumentIds: ['chapter'] })).toBe(
        '交付后，产出文档有修改，请核对交付说明。'
      );
    });
  });

  it('任务留言署名按 authorKind 和 authorLabel 显示，随界面语言切换用户与无名 Agent', async () => {
    const now = Date.now();
    const notes: readonly BaseGridTaskNoteEntry[] = [
      { id: 'n1', kind: 'approve', note: '已核对通过', createdAt: now - 10_000, authorKind: 'user', authorLabel: null },
      { id: 'n2', kind: 'return', note: 'Agent 退回重改', createdAt: now - 20_000, authorKind: 'agent', authorLabel: '审校 Agent' },
      { id: 'n3', kind: 'release', note: '未登记名称交接', createdAt: now - 30_000, authorKind: 'agent', authorLabel: null },
    ];
    const readAuthors = async (translate?: (key: string) => string) => {
      const { table, columns } = createDetailNotesFixture({ asyncNotes: notes });
      const host = document.createElement('div');
      document.body.appendChild(host);
      const app = createApp({
        render: () =>
          h(BaseRecordDetailPanel, {
            titleColumnId: 'c0',
            table,
            tableRows: readRowsByQuery(table.source),
            rowId: 'r_notes',
            columns,
            ...(translate ? { translate } : {}),
          }),
      });
      app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, { message: (_k, fb) => fb });
      try {
        app.mount(host);
        await nextTick();
        await new Promise(resolve => globalThis.setTimeout(resolve, 30));
        return Array.from(
          host.querySelectorAll<HTMLElement>('.base-detail-task__note-author'),
          el => el.textContent?.trim()
        );
      } finally {
        app.unmount();
        host.remove();
      }
    };

    expect(await readAuthors()).toEqual(['用户', '审校 Agent', 'Agent']);
    const enTranslate = (key: string) =>
      Object.prototype.hasOwnProperty.call(TASK_MESSAGES_EN, key)
        ? TASK_MESSAGES_EN[key as TaskMessageKey]
        : key;
    expect(await readAuthors(enTranslate)).toEqual(['User', '审校 Agent', 'Agent']);
  });
});

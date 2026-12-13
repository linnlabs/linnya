// @vitest-environment jsdom
import { SHARED_COMPONENT_LOCALIZATION_PORT_KEY } from '@linnya/renderer-ui/localization';
import type { BaseRowWindowSource, BaseWindowRow } from '@plugin/base/shared';
import { createApp, h, nextTick } from 'vue';
import { describe, expect, it } from 'vitest';
import type {
  BaseGridColumn,
  BaseGridTableSource,
  BaseGridTaskNoteEntry,
  BaseGridTaskPort,
  BaseGridTaskRowState,
} from '../../grid';
import BaseRecordDetailPanel from './BaseRecordDetailPanel.vue';

function createDetailNotesFixture(options?: {
  /** 交付后被改过的产出文档 ID。 */
  readonly changedDocumentIds?: readonly string[];
  /** 为 true 时记录带一列“产出”关系，指向 chapter（德全篇.md）与 appendix（附录.md）两份文档。 */
  readonly withOutputColumn?: boolean;
  readonly inlineNotes?: readonly BaseGridTaskNoteEntry[];
  readonly asyncNotes?: readonly BaseGridTaskNoteEntry[];
}) {
  const row: BaseWindowRow = {
    rowId: 'r_notes',
    version: 3,
    cells: {
      c0: '章节审校任务',
      ...(options?.withOutputColumn
        ? {
            c1: {
              kind: 'relation',
              targets: [
                { kind: 'document', id: 'chapter' },
                { kind: 'document', id: 'appendix' },
              ],
            },
          }
        : {}),
    },
    ...(options?.withOutputColumn
      ? { presentation: { c1: { text: '德全篇.md、附录.md', sortKey: null } } }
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
      render: () => h(BaseRecordDetailPanel, { table, rowId: 'r_notes', columns }),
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
      render: () => h(BaseRecordDetailPanel, { table, rowId: 'r_notes', columns }),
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

  it('通过意见按“通过意见”显示，并可从详情打开选填意见的表单', async () => {
    const { table, columns } = createDetailNotesFixture({
      asyncNotes: [
        { id: 'a1', kind: 'approve', note: '引文已逐条核对', createdAt: Date.now() - 60_000, authorLabel: '审核人' },
        { id: 'n1', kind: 'submit', note: '初稿', createdAt: Date.now() - 120_000, authorLabel: '写作 Agent' },
      ],
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () => h(BaseRecordDetailPanel, { table, rowId: 'r_notes', columns }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, { message: (_k, fb) => fb });
    try {
      app.mount(host);
      await nextTick();
      await new Promise(resolve => globalThis.setTimeout(resolve, 30));
      const approveItem = host.querySelector('[data-detail-task-note-kind="approve"]');
      expect(approveItem?.textContent).toContain('通过意见');
      expect(approveItem?.textContent).toContain('引文已逐条核对');

      host.querySelector<HTMLButtonElement>('[data-detail-task-action="approveWithNote"]')?.click();
      await nextTick();
      const form = host.querySelector<HTMLElement>('[data-detail-task-return-form="true"]');
      expect(form?.dataset.detailTaskReviewKind).toBe('approve');
      // 通过意见选填：没写内容时确认按钮也可用。
      expect(
        form?.querySelector<HTMLButtonElement>('[data-detail-task-return-submit="true"]')?.disabled
      ).toBe(false);
    } finally {
      app.unmount();
      host.remove();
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
        render: () => h(BaseRecordDetailPanel, { table, rowId: 'r_notes', columns }),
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

    it('只改了一份时点名那一份', async () => {
      expect(await readHint({ withOutputColumn: true, changedDocumentIds: ['appendix'] })).toBe(
        '交付后，「附录.md」有修改，请核对交付说明。'
      );
    });

    it('两份都改了时用顿号列出全部', async () => {
      expect(
        await readHint({ withOutputColumn: true, changedDocumentIds: ['chapter', 'appendix'] })
      ).toBe('交付后，「德全篇.md」、「附录.md」有修改，请核对交付说明。');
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
});

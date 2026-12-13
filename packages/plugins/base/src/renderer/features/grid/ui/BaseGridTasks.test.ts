// @vitest-environment jsdom
import { SHARED_COMPONENT_LOCALIZATION_PORT_KEY } from '@linnya/renderer-ui/localization';
import type { BaseRowWindowSource, BaseWindowRow } from '@plugin/base/shared';
import { createApp, h, nextTick } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import type { BaseGridColumn, BaseGridTableSource } from '../definitions/gridTypes';
import type {
  BaseGridTaskActionRequest,
  BaseGridTaskPort,
  BaseGridTaskRowState,
} from '../definitions/taskTypes';
import { BaseRecordDetailPanel } from '../../recordDetail';
import BaseGrid from './BaseGrid.vue';

const RECLAIM_DISABLED_REASON = '宿主目前只允许领取对话释放任务，用户暂时不能收回他人的领取。';

function mockViewportGeometry(): void {
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(440);
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(1100);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(440);
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(1100);
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    right: 1100,
    bottom: 440,
    width: 1100,
    height: 440,
    toJSON: () => ({}),
  });
}

function createHumanTaskFixture() {
  const rows: BaseWindowRow[] = [
    { rowId: 'r_todo', version: 1, cells: { c0: '待办任务', c1: 'st_todo' } },
    { rowId: 'r_doing_reclaimable', version: 2, cells: { c0: '进行中可收回', c1: 'st_doing' } },
    { rowId: 'r_doing_locked', version: 3, cells: { c0: '进行中暂不可收回', c1: 'st_doing' } },
    { rowId: 'r_review', version: 4, cells: { c0: '待审核任务', c1: 'st_review' } },
    { rowId: 'r_review_race', version: 5, cells: { c0: '待审核被抢先', c1: 'st_review' } },
    { rowId: 'r_approve_note', version: 6, cells: { c0: '待审核写意见', c1: 'st_review' } },
    { rowId: 'r_approve_plain', version: 7, cells: { c0: '待审核空意见', c1: 'st_review' } },
    { rowId: 'r_done', version: 6, cells: { c0: '已完成任务', c1: 'st_done' } },
  ];

  const now = Date.now();
  const stateMap = new Map<string, BaseGridTaskRowState>([
    [
      'r_todo',
      {
        rowId: 'r_todo',
        claimantLabel: null,
        lastActivityAt: null,
        actions: {
          reclaim: { visible: false, disabled: false },
          approve: { visible: false, disabled: false },
          return: { visible: false, disabled: false },
        },
      },
    ],
    [
      'r_doing_reclaimable',
      {
        rowId: 'r_doing_reclaimable',
        claimantLabel: '写作 Agent',
        claimedByOther: true,
        lastActivityAt: now - 5 * 60_000,
        actions: {
          reclaim: { visible: true, disabled: false },
          cancel: { visible: true, disabled: false },
          approve: { visible: false, disabled: false },
          return: { visible: false, disabled: false },
        },
      },
    ],
    [
      'r_doing_locked',
      {
        rowId: 'r_doing_locked',
        claimantLabel: '研究 Agent',
        claimedByOther: true,
        lastActivityAt: now - 12 * 60_000,
        actions: {
          reclaim: { visible: true, disabled: true, disabledReason: RECLAIM_DISABLED_REASON },
          approve: { visible: false, disabled: false },
          return: { visible: false, disabled: false },
        },
      },
    ],
    [
      'r_review',
      {
        rowId: 'r_review',
        reviewOutputs: { documentIds: ['chapter'], changedDocumentIds: ['chapter'] },
        claimantLabel: null,
        claimedByOther: false,
        lastActivityAt: now - 3 * 60_000,
        actions: {
          reclaim: { visible: false, disabled: false },
          approve: { visible: true, disabled: false },
          return: { visible: true, disabled: false },
        },
      },
    ],
    [
      'r_review_race',
      {
        rowId: 'r_review_race',
        claimantLabel: null,
        claimedByOther: false,
        lastActivityAt: now - 2 * 60_000,
        actions: {
          reclaim: { visible: false, disabled: false },
          approve: { visible: true, disabled: false },
          return: { visible: true, disabled: false },
        },
      },
    ],
    [
      'r_approve_note',
      {
        rowId: 'r_approve_note',
        claimantLabel: null,
        claimedByOther: false,
        lastActivityAt: now - 2 * 60_000,
        actions: {
          reclaim: { visible: false, disabled: false },
          approve: { visible: true, disabled: false },
          return: { visible: true, disabled: false },
        },
      },
    ],
    [
      'r_approve_plain',
      {
        rowId: 'r_approve_plain',
        claimantLabel: null,
        claimedByOther: false,
        lastActivityAt: now - 2 * 60_000,
        actions: {
          reclaim: { visible: false, disabled: false },
          approve: { visible: true, disabled: false },
          return: { visible: true, disabled: false },
        },
      },
    ],
    [
      'r_done',
      {
        rowId: 'r_done',
        claimantLabel: null,
        claimedByOther: false,
        lastActivityAt: now - 30 * 60_000,
        actions: {
          reclaim: { visible: false, disabled: false },
          approve: { visible: false, disabled: false },
          return: { visible: false, disabled: false },
        },
      },
    ],
  ]);

  const portCalls: BaseGridTaskActionRequest[] = [];
  const tasks: BaseGridTaskPort = {
    getRowState: row => stateMap.get(row.rowId) ?? null,
    async executeAction(req) {
      portCalls.push(req);
      if (req.rowId === 'r_review_race' && req.action === 'approve') {
        return {
          ok: false,
          code: 'already_claimed',
          claimedByLabel: '校对 Agent',
          message: '任务刚刚被校对 Agent 重新领取，当前版本已变更。',
        };
      }
      const idle: BaseGridTaskRowState = {
        rowId: req.rowId,
        claimantLabel: null,
        claimedByOther: false,
        lastActivityAt: now,
        actions: {
          reclaim: { visible: false, disabled: false },
          approve: { visible: false, disabled: false },
          return: { visible: false, disabled: false },
        },
      };
      stateMap.set(req.rowId, idle);
      return { ok: true, version: req.version + 1, rowState: idle };
    },
  };

  const source: BaseRowWindowSource = {
    async readWindow(req) {
      const start = req.window.kind === 'range' ? req.window.start : 0;
      return { start, rows: rows.slice(start, start + req.window.limit), nextCursor: null };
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
      return {
        ok: true,
        result: { rowId: req.rowId, columnId: req.columnId, version: req.expectedVersion + 1 },
      };
    },
  };

  const columns: readonly BaseGridColumn[] = [
    { id: 'c0', label: '任务', type: 'text', width: 180 },
    {
      id: 'c1',
      label: '状态',
      type: 'status',
      width: 120,
      options: [
        { id: 'st_todo', name: '待办', category: 'todo', color: 'gray' },
        { id: 'st_doing', name: '进行中', category: 'doing', color: 'blue' },
        { id: 'st_review', name: '待审核', category: 'review', color: 'orange' },
        { id: 'st_done', name: '已完成', category: 'done', color: 'green' },
      ],
    },
  ];

  const table: BaseGridTableSource = {
    source,
    containerId: 'tbl_tasks',
    columnIds: columns.map(c => c.id),
    tasks,
  };

  return { table, columns, portCalls };
}

describe('Human task actions: reclaim / approve / return', () => {
  it('网格行仅显示人的动作：收回走 AlertDialog 二次确认、退回空意见不可提交、不可用原因与争用冲突原样展示', async () => {
    const { table, columns, portCalls } = createHumanTaskFixture();
    const emitted: BaseGridTaskActionRequest[] = [];

    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(BaseGrid, {
          table,
          columns,
          prefetchEnabled: false,
          onTaskAction: (req: BaseGridTaskActionRequest) => emitted.push(req),
        }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_k, fallback) => fallback,
    });

    try {
      mockViewportGeometry();
      app.mount(host);
      await nextTick();

      await vi.waitFor(() => {
        expect(host.querySelector('[data-task-row="r_review"]')).not.toBeNull();
      });

      // 不再渲染任何领取/提交/释放按钮。
      expect(host.querySelector('[data-task-action="claim"]')).toBeNull();
      expect(host.querySelector('[data-task-action="submit"]')).toBeNull();
      expect(host.querySelector('[data-task-action="release"]')).toBeNull();

      // 待办、已完成行只展示状态信息，不显示动作按钮。
      expect(host.querySelector('[data-task-row="r_todo"] button')).toBeNull();
      expect(host.querySelector('[data-task-row="r_done"] button')).toBeNull();

      // 进行中暂不可收回：按端口状态禁态并透传原样 disabledReason。
      const lockedRow = host.querySelector<HTMLElement>('[data-task-row="r_doing_locked"]')!;
      const lockedBtn = lockedRow.querySelector<HTMLButtonElement>('[data-task-action="reclaim"]')!;
      expect(lockedBtn.disabled).toBe(true);
      expect(lockedBtn.closest('[data-linnya-tooltip]')?.getAttribute('data-linnya-tooltip')).toBe(
        RECLAIM_DISABLED_REASON
      );

      // 进行中：人只按结果改状态。“取消任务”确认框的“取消”按钮改叫“返回”，选返回不执行任何动作。
      const doingRow = host.querySelector<HTMLElement>('[data-task-row="r_doing_reclaimable"]')!;
      expect(doingRow.querySelector('[data-task-claimant="true"]')?.textContent).toContain('写作 Agent');
      const dialogButton = (text: string) =>
        Array.from(document.body.querySelectorAll<HTMLButtonElement>('.alert-dialog-footer button')).find(
          btn => btn.textContent?.trim() === text
        );
      doingRow.querySelector<HTMLButtonElement>('[data-task-action="cancel"]')?.click();
      await nextTick();
      expect(document.body.textContent).toContain('任务改为取消，不会再被领取');
      expect(dialogButton('取消')).toBeUndefined();
      dialogButton('返回')!.click();
      await nextTick();
      expect(portCalls).toHaveLength(0);

      // 放回待办：确认框说明任何对话都能重新领取，确认后才执行 reclaim。
      doingRow.querySelector<HTMLButtonElement>('[data-task-action="reclaim"]')?.click();
      await nextTick();
      expect(portCalls).toHaveLength(0);
      expect(document.body.textContent).toContain('任何对话都可以重新领取');
      const confirmBtn = dialogButton('放回待办')!;
      expect(confirmBtn).toBeDefined();
      confirmBtn.click();

      await vi.waitFor(() => {
        expect(portCalls).toContainEqual(
          expect.objectContaining({ rowId: 'r_doing_reclaimable', action: 'reclaim' })
        );
      });

      // 待审核行：退回打开就地浮层，空意见时提交按钮禁用，填写意见后携带 note 提交。
      const reviewRow = host.querySelector<HTMLElement>('[data-task-row="r_review"]')!;
      expect(reviewRow.textContent).toContain('交付后有修改');
      expect(reviewRow.querySelector('[data-task-action="approve"]')).not.toBeNull();
      reviewRow.querySelector<HTMLButtonElement>('[data-task-action="return"]')?.click();
      await nextTick();

      const popover = document.body.querySelector<HTMLElement>('[data-task-return-popover="true"]')!;
      expect(popover).not.toBeNull();
      expect(popover.textContent).toContain('下一位领取任务的 Agent 将收到退回意见');
      const submitBtn = popover.querySelector<HTMLButtonElement>('[data-task-return-submit="true"]')!;
      expect(submitBtn.disabled).toBe(true);

      const textarea = popover.querySelector<HTMLTextAreaElement>('textarea')!;
      textarea.value = '   ';
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
      await nextTick();
      expect(submitBtn.disabled).toBe(true);

      textarea.value = '请补充第二章引用的出处链接';
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
      await nextTick();
      expect(submitBtn.disabled).toBe(false);
      submitBtn.click();

      await vi.waitFor(() => {
        expect(portCalls).toContainEqual(
          expect.objectContaining({
            rowId: 'r_review',
            action: 'return',
            note: '请补充第二章引用的出处链接',
          })
        );
        expect(document.body.querySelector('[data-task-return-popover="true"]')).toBeNull();
      });

      // 通过并写意见：意见选填，空着提交等同一键通过；写了就带 note。
      const withNoteBtn = host.querySelector<HTMLButtonElement>(
        '[data-task-row="r_approve_note"] [data-task-action="approveWithNote"]'
      );
      expect(withNoteBtn).not.toBeNull();
      withNoteBtn?.click();
      await nextTick();
      const approvePopover = document.body.querySelector<HTMLElement>(
        '[data-task-return-popover="true"]'
      )!;
      expect(approvePopover.dataset.taskReviewKind).toBe('approve');
      expect(approvePopover.textContent).toContain('不会通知 Agent');
      const approveSubmit = approvePopover.querySelector<HTMLButtonElement>(
        '[data-task-return-submit="true"]'
      )!;
      expect(approveSubmit.textContent?.trim()).toBe('通过');
      expect(approveSubmit.disabled).toBe(false);
      const approveText = approvePopover.querySelector<HTMLTextAreaElement>('textarea')!;
      approveText.value = '出处已逐条核对';
      approveText.dispatchEvent(new Event('input', { bubbles: true }));
      await nextTick();
      approveSubmit.click();
      await vi.waitFor(() => {
        expect(portCalls).toContainEqual(
          expect.objectContaining({ rowId: 'r_approve_note', action: 'approve', note: '出处已逐条核对' })
        );
        expect(document.body.querySelector('[data-task-return-popover="true"]')).toBeNull();
      });
      host
        .querySelector<HTMLButtonElement>('[data-task-row="r_approve_plain"] [data-task-action="approveWithNote"]')
        ?.click();
      await nextTick();
      document.body
        .querySelector<HTMLButtonElement>('[data-task-return-submit="true"]')!
        .click();
      await vi.waitFor(() => {
        const plain = portCalls.find(
          call => call.rowId === 'r_approve_plain' && call.action === 'approve'
        );
        expect(plain).toBeDefined();
        expect(plain).not.toHaveProperty('note');
      });

      // 被别的对话抢先修改：保留冲突展示能力并原样显示端口拒绝消息。
      const raceRow = host.querySelector<HTMLElement>('[data-task-row="r_review_race"]')!;
      raceRow.querySelector<HTMLButtonElement>('[data-task-action="approve"]')?.click();
      await vi.waitFor(() => {
        const notice = host.querySelector('[data-task-notice-banner="true"]');
        expect(notice?.textContent).toContain('校对 Agent');
        expect(notice?.textContent).toContain('当前版本已变更');
      });
      expect(emitted.some(item => item.rowId === 'r_review_race' && item.action === 'approve')).toBe(
        true
      );
    } finally {
      app.unmount();
      host.remove();
      vi.restoreAllMocks();
    }
  });

  it('详情面板就地退回空意见不可提交，进行中暂不可收回直接展示端口原因，待办无动作按钮', async () => {
    const { table, columns, portCalls } = createHumanTaskFixture();

    const host = document.createElement('div');
    document.body.appendChild(host);
    const appReview = createApp({
      render: () =>
        h(BaseRecordDetailPanel, {
          table,
          rowId: 'r_review',
          columns,
        }),
    });
    appReview.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_k, fallback) => fallback,
    });

    try {
      appReview.mount(host);
      await nextTick();
      await vi.waitFor(() => {
        expect(host.querySelector('[data-detail-task-action="approve"]')).not.toBeNull();
      });
      expect(host.querySelector('[data-detail-task-action="claim"]')).toBeNull();
      expect(host.querySelector('[data-detail-task-action="submit"]')).toBeNull();
      expect(host.querySelector('[data-detail-task-action="release"]')).toBeNull();

      host.querySelector<HTMLButtonElement>('[data-detail-task-action="return"]')?.click();
      await nextTick();

      const form = host.querySelector<HTMLElement>('[data-detail-task-return-form="true"]')!;
      expect(form).not.toBeNull();
      const submitBtn = form.querySelector<HTMLButtonElement>('[data-detail-task-return-submit="true"]')!;
      expect(submitBtn.disabled).toBe(true);
      // 退回表单打开时，这一区只有“确认退回”一个主操作，“通过”退为次操作。
      const taskSection = host.querySelector<HTMLElement>('[data-detail-section="task"]')!;
      const primaries = Array.from(taskSection.querySelectorAll('.linnya-ui-button--primary'));
      expect(primaries).toEqual([submitBtn]);

      const textarea = form.querySelector<HTMLTextAreaElement>('textarea')!;
      textarea.value = '终稿缺少结尾总结段落';
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
      await nextTick();
      expect(submitBtn.disabled).toBe(false);
      submitBtn.click();

      await vi.waitFor(() => {
        expect(portCalls[0]).toMatchObject({
          rowId: 'r_review',
          action: 'return',
          note: '终稿缺少结尾总结段落',
        });
      });
    } finally {
      appReview.unmount();
    }

    // 校验进行中暂不可收回行原样展示不可用原因；待办行无动作按钮。
    const appLocked = createApp({
      render: () =>
        h(BaseRecordDetailPanel, {
          table,
          rowId: 'r_doing_locked',
          columns,
        }),
    });
    appLocked.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_k, fallback) => fallback,
    });
    try {
      appLocked.mount(host);
      await nextTick();
      await vi.waitFor(() => {
        expect(host.querySelector('[data-detail-task-disabled-reason="true"]')).not.toBeNull();
      });
      expect(
        host.querySelector('[data-detail-task-disabled-reason="true"]')?.textContent?.trim()
      ).toBe(RECLAIM_DISABLED_REASON);
      // 不可用原因只说一次：按钮上不再挂同样内容的悬停提示。
      const lockedSection = host.querySelector<HTMLElement>('[data-detail-section="task"]')!;
      expect(lockedSection.textContent?.split(RECLAIM_DISABLED_REASON).length).toBe(2);
      expect(lockedSection.querySelector('[data-linnya-tooltip]')).toBeNull();
      const reclaimBtn = host.querySelector<HTMLButtonElement>(
        '[data-detail-task-action="reclaim"]'
      )!;
      expect(reclaimBtn.disabled).toBe(true);
    } finally {
      appLocked.unmount();
    }

    const appTodo = createApp({
      render: () =>
        h(BaseRecordDetailPanel, {
          table,
          rowId: 'r_todo',
          columns,
        }),
    });
    appTodo.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_k, fallback) => fallback,
    });
    try {
      appTodo.mount(host);
      await nextTick();
      await vi.waitFor(() => {
        expect(host.querySelector('[data-detail-section="task"]')).not.toBeNull();
      });
      expect(host.querySelector('[data-detail-task-action]')).toBeNull();
    } finally {
      appTodo.unmount();
      host.remove();
    }
  });
});

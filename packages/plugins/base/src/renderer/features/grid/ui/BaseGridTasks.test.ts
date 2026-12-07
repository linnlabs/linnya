// @vitest-environment jsdom
import { SHARED_COMPONENT_LOCALIZATION_PORT_KEY } from '@linnya/renderer-ui/localization';
import type { BaseRowWindowSource, BaseWindowRow } from '@plugin/base/shared';
import { createApp, h, nextTick } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import type { BaseGridColumn, BaseGridTableSource } from '../definitions/gridTypes';
import type { BaseGridTaskActionRequest, BaseGridTaskPort, BaseGridTaskRowState } from '../definitions/taskTypes';
import { BaseRecordDetailPanel } from '../../recordDetail';
import BaseGrid from './BaseGrid.vue';

function createTaskFixture() {
  const rows: BaseWindowRow[] = [
    { rowId: 'r_open', version: 1, cells: { c0: '待领任务', c1: 'st_todo' } },
    { rowId: 'r_mine', version: 2, cells: { c0: '我已领任务', c1: 'st_doing' } },
    { rowId: 'r_other', version: 3, cells: { c0: '他人已领任务', c1: 'st_doing' } },
    { rowId: 'r_race', version: 1, cells: { c0: '并发争领任务', c1: 'st_todo' } },
  ];

  const now = Date.now();
  const stateMap = new Map<string, BaseGridTaskRowState>([
    [
      'r_open',
      {
        rowId: 'r_open',
        claimantLabel: null,
        lastActivityAt: null,
        actions: {
          claim: { visible: true, disabled: false },
          submit: { visible: false, disabled: true },
          release: { visible: false, disabled: true },
        },
      },
    ],
    [
      'r_mine',
      {
        rowId: 'r_mine',
        claimantLabel: '我（当前会话）',
        claimedByOther: false,
        lastActivityAt: now - 5 * 60_000,
        actions: {
          claim: { visible: false, disabled: true },
          submit: { visible: true, disabled: false },
          release: { visible: true, disabled: false },
        },
      },
    ],
    [
      'r_other',
      {
        rowId: 'r_other',
        claimantLabel: '写作 Agent',
        claimedByOther: true,
        lastActivityAt: now - 15 * 60_000,
        actions: {
          claim: { visible: true, disabled: true, disabledReason: '已由「写作 Agent」领取' },
          submit: { visible: true, disabled: true, disabledReason: '已由「写作 Agent」领取' },
          release: { visible: true, disabled: true, disabledReason: '已由「写作 Agent」领取' },
        },
      },
    ],
    [
      'r_race',
      {
        rowId: 'r_race',
        claimantLabel: null,
        lastActivityAt: now - 20 * 60_000,
        actions: {
          claim: { visible: true, disabled: false },
          submit: { visible: false, disabled: true },
          release: { visible: false, disabled: true },
        },
      },
    ],
  ]);

  const portCalls: BaseGridTaskActionRequest[] = [];
  const tasks: BaseGridTaskPort = {
    getRowState: row => stateMap.get(row.rowId) ?? null,
    async executeAction(req) {
      portCalls.push(req);
      if (req.rowId === 'r_race' && req.action === 'claim') {
        return {
          ok: false,
          code: 'already_claimed',
          claimedByLabel: '研究 Agent',
          message: '任务刚刚被研究 Agent 抢先领取。',
        };
      }
      if (req.action === 'claim') {
        const next: BaseGridTaskRowState = {
          rowId: req.rowId,
          claimantLabel: '我（当前会话）',
          claimedByOther: false,
          lastActivityAt: now,
          actions: {
            claim: { visible: false, disabled: true },
            submit: { visible: true, disabled: false },
            release: { visible: true, disabled: false },
          },
        };
        stateMap.set(req.rowId, next);
        return { ok: true, version: req.version + 1, rowState: next };
      }
      const next: BaseGridTaskRowState = {
        rowId: req.rowId,
        claimantLabel: null,
        claimedByOther: false,
        lastActivityAt: now,
        actions: {
          claim: { visible: true, disabled: false },
          submit: { visible: false, disabled: true },
          release: { visible: false, disabled: true },
        },
      };
      stateMap.set(req.rowId, next);
      return { ok: true, version: req.version + 1, rowState: next };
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
      return { ok: true, result: { rowId: req.rowId, columnId: req.columnId, version: req.expectedVersion + 1 } };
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

describe('Task claim / submit / release UI', () => {
  it('网格行展示领取者与最近活动、联动领取/提交/释放、他人领取禁态说明与争领失败提示', async () => {
    const { table, columns, portCalls } = createTaskFixture();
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
      vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(400);
      vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(900);
      vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(400);
      vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(900);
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
      });
      app.mount(host);
      await nextTick();

      await vi.waitFor(() => {
        expect(host.querySelector('[data-task-row="r_other"]')).not.toBeNull();
      });

      // 任务协作列不固定在右缘，避免遮挡相邻数据列；未悬停/未选中行默认收起操作按钮，领取者与活动时间常显。
      const taskHeader = host.querySelector<HTMLElement>('[data-task-column-sticky="false"]');
      expect(taskHeader).not.toBeNull();
      expect(taskHeader?.classList.contains('base-grid__header-cell--frozen-right')).toBe(false);

      const otherRow = host.querySelector<HTMLElement>('[data-task-row="r_other"]')!;
      expect(otherRow.closest('[data-task-column-sticky="false"]')).not.toBeNull();
      expect(otherRow.dataset.taskActionsVisible).toBeUndefined();
      expect(otherRow.querySelector('[data-task-claimant="true"]')?.textContent).toContain(
        '写作 Agent'
      );
      expect(otherRow.querySelector('[data-task-activity="true"]')?.textContent?.trim().length).toBeGreaterThan(0);

      // 悬停该行后操作按钮显露，他人领取行保持禁态说明。
      const otherRowEl = otherRow.closest<HTMLElement>('.base-grid__row')!;
      otherRowEl.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
      await nextTick();
      expect(otherRow.dataset.taskActionsVisible).toBe('true');
      const otherClaimBtn = otherRow.querySelector<HTMLButtonElement>('[data-task-action="claim"]')!;
      expect(otherClaimBtn.disabled).toBe(true);

      // 未领取行：点击“领取”派发事件并调用端口，成功后按钮联动切换为“提交”“释放”
      const openRow = host.querySelector<HTMLElement>('[data-task-row="r_open"]')!;
      openRow.querySelector<HTMLButtonElement>('[data-task-action="claim"]')?.click();
      await vi.waitFor(() => {
        expect(openRow.querySelector('[data-task-action="submit"]')).not.toBeNull();
        expect(openRow.querySelector('[data-task-action="release"]')).not.toBeNull();
      });
      expect(emitted[0]).toMatchObject({ rowId: 'r_open', action: 'claim' });

      // 争领失败行：点击“领取”展示明确争领失败提示
      const raceRow = host.querySelector<HTMLElement>('[data-task-row="r_race"]')!;
      raceRow.querySelector<HTMLButtonElement>('[data-task-action="claim"]')?.click();
      await vi.waitFor(() => {
        const notice = host.querySelector('[data-task-notice-banner="true"]');
        expect(notice?.textContent).toContain('研究 Agent');
        expect(notice?.textContent).toContain('争领失败');
      });
      expect(portCalls.some(c => c.rowId === 'r_race' && c.action === 'claim')).toBe(true);
    } finally {
      app.unmount();
      host.remove();
      vi.restoreAllMocks();
    }
  });

  it('记录详情面板同样展示领取者/活动并支持携带交付说明提交与争领提示', async () => {
    const { table, columns, portCalls } = createTaskFixture();
    const emitted: BaseGridTaskActionRequest[] = [];

    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(BaseRecordDetailPanel, {
          table,
          rowId: 'r_mine',
          columns,
          onTaskAction: (req: BaseGridTaskActionRequest) => emitted.push(req),
        }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_k, fallback) => fallback,
    });

    try {
      app.mount(host);
      await nextTick();
      await vi.waitFor(() => {
        expect(host.querySelector('[data-detail-section="task"]')).not.toBeNull();
      });
      expect(host.querySelector('[data-detail-task-claimant="true"]')?.textContent).toContain(
        '我（当前会话）'
      );

      // 填写交付说明并点击提交
      const noteWrap = host.querySelector<HTMLElement>('[data-detail-task-note="true"]')!;
      const noteInput =
        noteWrap instanceof HTMLInputElement ? noteWrap : noteWrap.querySelector<HTMLInputElement>('input')!;
      noteInput.value = '已完成终稿审校';
      noteInput.dispatchEvent(new Event('input', { bubbles: true }));
      await nextTick();

      host.querySelector<HTMLButtonElement>('[data-detail-task-action="submit"]')?.click();
      await vi.waitFor(() => {
        expect(portCalls[0]).toMatchObject({
          rowId: 'r_mine',
          action: 'submit',
          note: '已完成终稿审校',
        });
      });
      expect(emitted[0]).toMatchObject({ rowId: 'r_mine', action: 'submit', note: '已完成终稿审校' });
    } finally {
      app.unmount();
      host.remove();
    }
  });
});

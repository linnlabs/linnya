// @vitest-environment jsdom
import assert from 'node:assert/strict';
import { createApp, h } from 'vue';
import { createPinia } from 'pinia';
import { expect, it, vi } from 'vitest';
import { registerMessageCatalogs, useLocalizationStore } from '@app/localization';
import { markReviewViewed } from '../base/src/backend/features/agentReview';
import BaseTable from '../base/src/renderer/features/baseDocument/BaseTable.vue';
import { createMemoryRowWindowSource } from '../base/src/renderer/dev/memoryRowWindowSource';
import { baseMessages } from '../base/src/renderer/features/localization/messages';
import {
  agentReviewMessage,
  type BaseAgentGroup,
  type BaseAgentReviewPort,
} from '../base/src/shared/features/agentReview/messages';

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
    assert(current && msg.op !== 'list');
    current = msg.op === 'finish' ? null : (markReviewViewed(current, msg) ?? current);
    return true;
  });
  const memory = createMemoryRowWindowSource({ rows: 3, columns: 2, delayMs: 0 });
  const agentReview: BaseAgentReviewPort = {
    async list() {
      return current ? [current] : [];
    },
    subscribe() {
      return () => {};
    },
    update,
  };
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
        emptyText: 'No columns',
        columns: [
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

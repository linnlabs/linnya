// @vitest-environment jsdom
import type { JsonValue } from '@app/schemas';
import { SHARED_COMPONENT_LOCALIZATION_PORT_KEY } from '@linnya/renderer-ui/localization';
import { createApp, h, nextTick } from 'vue';
import { describe, expect, it } from 'vitest';
import type { BaseGridTableSource } from '../../definitions/gridTypes';
import type { GridEditSession } from '../../functions/cellEditors';
import BaseGridStructuredEditor from './BaseGridStructuredEditor.vue';

function createStubTable(): BaseGridTableSource {
  return {
    containerId: 'tbl_rec',
    columnIds: ['c_sched'],
    sorts: [],
    source: {
      async readWindow() {
        return { start: 0, rows: [], nextCursor: null };
      },
      async count() {
        return 0;
      },
      async locate() {
        return null;
      },
      subscribe() {
        return () => {};
      },
      async writeCell() {
        return { ok: false, code: 'not_found', message: 'stub' };
      },
    },
  };
}

describe('BaseGridStructuredEditor recurrence via RecurrenceFields', () => {
  it('renders @linnya/renderer-ui RecurrenceFields and commits structured schedule payloads', async () => {
    const committed: JsonValue[] = [];
    const session: GridEditSession = {
      rowId: 'r0',
      columnId: 'c_sched',
      columnType: 'recurrence',
      column: { id: 'c_sched', label: '检查周期', type: 'recurrence', width: 180 },
      interactionMode: 'popover',
      rowIndex: 0,
      initialValue: {
        kind: 'schedule',
        schedule: { kind: 'weekly', weekdays: [1, 3], time: '10:00' },
        nextAt: null,
      },
      expectedVersion: 1,
      draft: '',
      draftValue: {
        kind: 'schedule',
        schedule: { kind: 'weekly', weekdays: [1, 3], time: '10:00' },
        nextAt: null,
      },
      filterQuery: '',
      errorMessage: null,
      conflict: null,
      submitting: false,
      replaceOnEntry: false,
    };

    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(BaseGridStructuredEditor, {
          session,
          table: createStubTable(),
          onCommitValue: (value: JsonValue) => {
            committed.push(value);
          },
        }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_key, fallback) => fallback,
    });

    try {
      app.mount(host);
      await nextTick();

      // 确认渲染的是组件库 RecurrenceFields（含星期按钮组），不再是自拼控件。
      expect(host.querySelector('.linnya-ui-recurrence__row')).not.toBeNull();
      const weekdayButtons = host.querySelectorAll<HTMLButtonElement>('.linnya-ui-recurrence__weekday');
      expect(weekdayButtons).toHaveLength(7);

      // 点击周五（索引 4），再点确认提交，验证发出的周期值包含 [1, 3, 5]。
      weekdayButtons[4]?.click();
      await nextTick();
      host.querySelector<HTMLButtonElement>('[data-popover-confirm="true"]')?.click();
      await nextTick();

      expect(committed).toEqual([
        {
          kind: 'schedule',
          schedule: { kind: 'weekly', weekdays: [1, 3, 5], time: '10:00' },
          nextAt: null,
        },
      ]);
    } finally {
      app.unmount();
      host.remove();
    }
  });
});

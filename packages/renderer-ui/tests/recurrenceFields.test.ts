// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, ref, type App } from 'vue';
import { RecurrenceFields, type RecurrenceDraft } from '@linnya/renderer-ui';

const INTERVALS = [1, 2, 3, 4, 6, 8, 12] as const;
type Interval = (typeof INTERVALS)[number];

const BASE: RecurrenceDraft<Interval> = {
  kind: 'weekly',
  date: '2026-11-24',
  time: '09:00',
  everyHours: 1,
  minute: 0,
  weekdays: [1],
  monthDay: 1,
  expression: '0 9 * * 1-5',
};

let mounted: { app: App; host: HTMLDivElement } | null = null;

/** 像表单那样用 v-model 接住组件发出的新草稿，返回当前值的引用。 */
function mount(initial: RecurrenceDraft<Interval>) {
  const draft = ref<RecurrenceDraft<Interval>>(initial);
  const host = document.createElement('div');
  document.body.appendChild(host);
  const app = createApp({
    render: () => h(RecurrenceFields<Interval>, {
      modelValue: draft.value,
      hourlyIntervals: INTERVALS,
      'onUpdate:modelValue': (value: RecurrenceDraft<Interval>) => { draft.value = value; },
    }),
  });
  app.mount(host);
  mounted = { app, host };
  return { draft, host };
}

function weekdayButtons(host: HTMLElement): HTMLButtonElement[] {
  return [...host.querySelectorAll<HTMLButtonElement>('[role="group"] button')];
}

afterEach(() => {
  mounted?.app.unmount();
  mounted?.host.remove();
  mounted = null;
});

describe('周期编辑行', () => {
  it('每周：按星期切换，至少留一天，其他字段原样保留', async () => {
    const { draft, host } = mount(BASE);
    const buttons = weekdayButtons(host);
    expect(buttons.map(button => button.textContent)).toEqual(['一', '二', '三', '四', '五', '六', '日']);
    expect(buttons[0].getAttribute('aria-pressed')).toBe('true');

    buttons[4].click();
    await nextTick();
    expect(draft.value.weekdays).toEqual([1, 5]);
    expect(draft.value.expression).toBe(BASE.expression);

    buttons[0].click();
    await nextTick();
    buttons[4].click();
    await nextTick();
    expect(draft.value.weekdays).toEqual([5]);
  });

  it('换方式时只出现这种方式需要的控件', async () => {
    const { draft, host } = mount({ ...BASE, kind: 'hourly' });
    expect(host.querySelector('[aria-label="时间"]')).toBeNull();
    expect(host.querySelector('[aria-label="间隔"]')).not.toBeNull();
    expect(host.querySelector('[aria-label="分钟"]')).not.toBeNull();

    draft.value = { ...draft.value, kind: 'cron' };
    await nextTick();
    const cron = host.querySelector<HTMLInputElement>('input[aria-label="自定义"]');
    expect(cron?.value).toBe(BASE.expression);
    expect(cron?.placeholder).toBe('分 时 日 月 星期');

    draft.value = { ...draft.value, kind: 'daily' };
    await nextTick();
    expect(host.querySelector('input[aria-label="时间"]')).not.toBeNull();
    expect(weekdayButtons(host)).toHaveLength(0);
  });

  it('自定义写法随输入更新草稿', async () => {
    const { draft, host } = mount({ ...BASE, kind: 'cron' });
    const input = host.querySelector<HTMLInputElement>('input[aria-label="自定义"]');
    if (!input) throw new Error('cron input not found');
    input.value = '0 8 * * *';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await vi.waitFor(() => expect(draft.value.expression).toBe('0 8 * * *'));
    expect(draft.value.kind).toBe('cron');
  });
});

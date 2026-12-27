// @vitest-environment jsdom
import '../../../shared/testkit/workspaceNotifications';
import type { BaseColumnStatistics, BaseRowQuery, BaseRowWindowSource, BaseStatistic } from '@plugin/base/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, ref } from 'vue';
import { createDevGridFixture } from '../../../dev/devGridAdapter';
import type { BaseGridColumn, BaseGridTableSource } from '../definitions/gridTypes';
import BaseGrid from './BaseGrid.vue';

function stubViewportGeometry(width = 960, height = 420) {
  const spies = [
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(width),
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(height),
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(width),
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(height),
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement
    ) {
      return {
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: width,
        bottom: height,
        width,
        height,
        toJSON: () => ({}),
      };
    }),
  ];
  return () => {
    for (const spy of spies) spy.mockRestore();
  };
}

describe('BaseGrid 底部统计行', () => {
  const cleanups: (() => void)[] = [];

  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()?.();
  });

  it('显示记录数、按列类型列出统计选项、按数字格式展示并持久化，滚动不重算，刷新中保留旧值并显示加载态', async () => {
    cleanups.push(stubViewportGeometry());

    const baseFixture = createDevGridFixture({ rows: 5, columns: 3, delayMs: 0 });
    const savedCalls: {
      readonly viewId: string | null;
      readonly expectedLayoutRevision: number;
      readonly statistics: Readonly<Record<string, BaseStatistic>>;
    }[] = [];

    let statsCallCount = 0;
    let deferredResolve:
      | ((val: { readonly count: number; readonly columns: Readonly<Record<string, BaseColumnStatistics>> }) => void)
      | null = null;
    let holdNextStats = false;

    const wrappedSource: BaseRowWindowSource = {
      ...baseFixture.source,
      async statistics(query: BaseRowQuery) {
        statsCallCount += 1;
        const result = await baseFixture.source.statistics!(query);
        if (holdNextStats) {
          holdNextStats = false;
          return new Promise(resolve => {
            deferredResolve = resolve;
          });
        }
        return result;
      },
      operations: {
        ...baseFixture.source.operations!,
        async saveViewStatistics(req) {
          savedCalls.push({
            viewId: req.viewId,
            expectedLayoutRevision: req.expectedLayoutRevision,
            statistics: req.statistics,
          });
          return baseFixture.source.operations!.saveViewStatistics!(req);
        },
      },
    };

    const columns: readonly BaseGridColumn[] = [
      { id: 'c0', label: '名称', type: 'text', width: 200 },
      {
        id: 'c1',
        label: '金额',
        type: 'number',
        width: 160,
        settings: { decimalPlaces: 2, useGrouping: true, prefix: '¥', suffix: '元' },
      },
      { id: 'c2', label: '备注', type: 'text', width: 160 },
    ];

    const tableRef = ref<BaseGridTableSource>({
      source: wrappedSource,
      containerId: baseFixture.containerId,
      columnIds: columns.map(c => c.id),
      sorts: [],
    });

    const host = document.createElement('div');
    document.body.appendChild(host);
    cleanups.push(() => host.remove());

    const app = createApp({
      render: () => h(BaseGrid, { table: tableRef.value, columns }),
    });
    app.mount(host);
    cleanups.push(() => app.unmount());

    await vi.waitFor(() => {
      expect(host.querySelector('[data-grid-record-count="true"]')?.getAttribute('data-record-count')).toBe('5');
    });

    // 未开启任何列统计时，不触发全表扫描
    expect(statsCallCount).toBe(0);

    // 1. 文本列只显示：不统计、已填、未填
    const c2Trigger = host.querySelector<HTMLButtonElement>('[data-summary-column-trigger="c2"] button');
    expect(c2Trigger).not.toBeNull();
    c2Trigger!.click();
    await nextTick();
    // 只看这个按钮打开的菜单：刚关掉的另一份还在播退场动画，仍留在页面上。
    const extractSummaryChoices = (trigger: HTMLButtonElement) =>
      Array.from(
        document
          .getElementById(trigger.getAttribute('aria-controls') ?? '')
          ?.querySelectorAll<HTMLElement>('[role="option"]') ?? []
      )
        .map(el =>
          Array.from(el.classList)
            .find(name => name.startsWith('base-grid__menu-opt--summary-'))
            ?.slice('base-grid__menu-opt--summary-'.length)
        )
        .filter((choice): choice is string => Boolean(choice));

    const textOptions = extractSummaryChoices(c2Trigger!);
    expect(textOptions).toEqual(['none', 'filled', 'unfilled']);
    // 关掉再点数字列 c1
    c2Trigger!.click();
    await nextTick();

    // 2. 数字列包含求和、平均、最小、最大
    const c1Trigger = host.querySelector<HTMLButtonElement>('[data-summary-column-trigger="c1"] button');
    expect(c1Trigger).not.toBeNull();
    c1Trigger!.click();
    await nextTick();
    const numberOptions = extractSummaryChoices(c1Trigger!);
    expect(numberOptions).toEqual(['none', 'filled', 'unfilled', 'sum', 'average', 'min', 'max']);

    // 选择「求和」
    const sumOpt = document.querySelector<HTMLButtonElement>('.base-grid__menu-opt--summary-sum');
    sumOpt!.click();
    await vi.waitFor(() => {
      expect(statsCallCount).toBe(1);
      expect(savedCalls).toHaveLength(1);
      expect(savedCalls[0].statistics).toEqual({ c1: 'sum' });
      const valText = c1Trigger!.querySelector('[data-summary-value="true"]')?.textContent?.trim();
      expect(valText).toMatch(/^¥.*元$/);
    });
    const prevSumText = c1Trigger!.querySelector('[data-summary-value="true"]')?.textContent?.trim();

    // 3. 纵向/横向滚动绝不重算统计
    const viewport = host.querySelector<HTMLElement>('.base-grid__viewport')!;
    viewport.scrollTop = 120;
    viewport.scrollLeft = 40;
    viewport.dispatchEvent(new Event('scroll'));
    await new Promise(resolve => setTimeout(resolve, 160));
    expect(statsCallCount).toBe(1);

    // 4. 筛选或数据变化触发刷新；刷新中保留旧值并挂 loading 态
    holdNextStats = true;
    tableRef.value = {
      ...tableRef.value,
      filter: {
        kind: 'all',
        terms: [{ kind: 'gt', fieldId: 'c1', value: 0 }],
      },
    };
    await vi.waitFor(() => {
      expect(statsCallCount).toBe(2);
      expect(host.querySelector('[data-grid-summary-footer="true"]')?.getAttribute('data-statistics-loading')).toBe('true');
    });
    // 刷新进行中仍展示上一次的格式化结果
    expect(c1Trigger!.querySelector('[data-summary-value="true"]')?.textContent?.trim()).toBe(prevSumText);

    // 结束本次刷新后更新为新值并清除 loading
    deferredResolve!({
      count: 2,
      columns: {
        c0: { filled: 2, unfilled: 0 },
        c1: { filled: 2, unfilled: 0, numeric: { sum: 12345.6, average: 6172.8, min: 1000, max: 11345.6 } },
        c2: { filled: 2, unfilled: 0 },
      },
    });
    await vi.waitFor(() => {
      expect(host.querySelector('[data-grid-summary-footer="true"]')?.getAttribute('data-statistics-loading')).toBeNull();
      expect(host.querySelector('[data-grid-record-count]')?.getAttribute('data-record-count')).toBe('2');
      expect(c1Trigger!.querySelector('[data-summary-value="true"]')?.textContent?.trim()).toBe('¥12,345.60元');
    });

    // 整窗失效当轮就应发起统计。读取失败后只能显示行窗口的条数，不能继续展示旧合计。
    const reload = vi.spyOn(wrappedSource, 'statistics').mockRejectedValueOnce(new Error('读取失败'));
    tableRef.value = { ...tableRef.value, windowRevision: 1 };
    await nextTick();
    expect(reload).toHaveBeenCalledOnce();
    const count = await baseFixture.source.count({
      containerId: baseFixture.containerId, filter: tableRef.value.filter, sorts: [],
    });
    await vi.waitFor(() => {
      expect(host.querySelector('[data-grid-record-count]')?.getAttribute('data-record-count')).toBe(String(count));
      expect(c1Trigger!.querySelector('[data-summary-value]')?.textContent?.trim()).toBe('—');
    });
  });
});

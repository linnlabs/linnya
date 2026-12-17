// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, ref } from 'vue';
import { createAllTypesDevPreset } from '../../../dev/devAllTypesPreset';
import BaseBoardView from './BaseBoardView.vue';

function stubGeometry(width = 1000, height = 600) {
  const spies = [
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(width),
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(height),
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(width),
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(height),
  ];
  return () => {
    for (const spy of spies) spy.mockRestore();
  };
}

describe('BaseBoardView 列折叠与恢复', () => {
  const cleanups: (() => void)[] = [];

  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()?.();
  });

  it('点击列头折叠按钮将列收成竖条并触发 update:collapsedGroupKeys，再点竖条展开，重挂载后会话内记住折叠状态', async () => {
    cleanups.push(stubGeometry());

    const preset = createAllTypesDevPreset({ rows: 12, delayMs: 0 });
    const emittedKeys: (readonly string[])[] = [];

    const host = document.createElement('div');
    document.body.appendChild(host);
    cleanups.push(() => host.remove());

    const boardRef = ref<InstanceType<typeof BaseBoardView> | null>(null);
    const app = createApp({
      render: () =>
        h(BaseBoardView, {
          titleColumnId: 'c0',
          ref: boardRef,
          table: preset.table,
          columns: preset.columns,
          groupColumnId: 'c2',
          'onUpdate:collapsedGroupKeys': (keys: readonly string[]) => emittedKeys.push(keys),
        }),
    });
    app.mount(host);
    cleanups.push(() => app.unmount());

    await vi.waitFor(() => {
      expect(host.querySelectorAll('[data-board-lane-key]').length).toBeGreaterThanOrEqual(3);
    });

    const firstLane = host.querySelector<HTMLElement>('[data-board-lane-key]')!;
    const firstKey = firstLane.getAttribute('data-board-lane-key')!;
    expect(firstLane.getAttribute('data-board-lane-collapsed')).toBeNull();

    // 折叠第一列
    const collapseBtn = firstLane.querySelector<HTMLButtonElement>(
      '[data-board-lane-toggle-collapse="true"]'
    )!;
    collapseBtn.click();
    await nextTick();

    expect(firstLane.getAttribute('data-board-lane-collapsed')).toBe('true');
    expect(firstLane.querySelector('[data-board-lane-collapsed-strip="true"]')).not.toBeNull();
    expect(firstLane.querySelector('.base-board__lane-viewport')).toBeNull();
    expect(emittedKeys[emittedKeys.length - 1]).toEqual([firstKey]);

    // 卸载后重新挂载（会话内应仍记住折叠状态）
    app.unmount();
    const host2 = document.createElement('div');
    document.body.appendChild(host2);
    cleanups.push(() => host2.remove());
    const app2 = createApp({
      render: () =>
        h(BaseBoardView, {
          titleColumnId: 'c0',
          table: preset.table,
          columns: preset.columns,
          groupColumnId: 'c2',
        }),
    });
    app2.mount(host2);
    cleanups.push(() => app2.unmount());

    await vi.waitFor(() => {
      const lane2 = host2.querySelector<HTMLElement>(`[data-board-lane-key="${firstKey}"]`);
      expect(lane2?.getAttribute('data-board-lane-collapsed')).toBe('true');
    });

    // 点击折叠条展开
    const strip = host2.querySelector<HTMLElement>(
      `[data-board-lane-key="${firstKey}"] [data-board-lane-collapsed-strip="true"]`
    )!;
    strip.click();
    await nextTick();
    expect(
      host2
        .querySelector<HTMLElement>(`[data-board-lane-key="${firstKey}"]`)
        ?.getAttribute('data-board-lane-collapsed')
    ).toBeNull();
  });
});

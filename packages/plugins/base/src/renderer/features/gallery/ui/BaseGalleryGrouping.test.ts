// @vitest-environment jsdom
import type { BaseView } from '@plugin/base/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, ref } from 'vue';
import { createAllTypesDevPreset } from '../../../dev/devAllTypesPreset';
import BaseGalleryView from './BaseGalleryView.vue';

function stubGeometry(width = 1000, height = 700) {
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

describe('BaseGalleryView 分组显示与折叠', () => {
  const cleanups: (() => void)[] = [];

  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()?.();
  });

  it('按一列分组显示分组头与组内卡片，支持折叠展开分组并支持在配置条切换分组列', async () => {
    cleanups.push(stubGeometry());

    const preset = createAllTypesDevPreset({ rows: 12, delayMs: 0 });
    const groupUpdates: BaseView['group'][] = [];
    const openedRowIds: string[] = [];

    const host = document.createElement('div');
    document.body.appendChild(host);
    cleanups.push(() => host.remove());

    const galleryRef = ref<InstanceType<typeof BaseGalleryView> | null>(null);
    const groupColRef = ref<string | null>('c2');

    const app = createApp({
      render: () =>
        h(BaseGalleryView, {
          titleColumnId: 'c0',
          ref: galleryRef,
          table: preset.table,
          columns: preset.columns,
          groupColumnId: groupColRef.value,
          'onUpdate:group': (group: BaseView['group']) => {
            groupUpdates.push(group);
            groupColRef.value = group?.columnId ?? null;
          },
          onOpenRowDetail: (rowId: string) => openedRowIds.push(rowId),
        }),
    });
    app.mount(host);
    cleanups.push(() => app.unmount());

    await vi.waitFor(() => {
      expect(host.querySelectorAll('[data-gallery-group-header="true"]').length).toBeGreaterThanOrEqual(2);
      expect(host.querySelectorAll('.base-gallery__card').length).toBeGreaterThan(0);
    });

    // 折叠第一个分组后，该分组下的卡片行被收起
    const firstHeader = host.querySelector<HTMLElement>('[data-gallery-group-header="true"]')!;
    const firstKey = firstHeader.getAttribute('data-gallery-group-key')!;
    expect(firstHeader.getAttribute('data-gallery-group-collapsed')).toBe('false');
    expect(host.querySelectorAll(`[data-gallery-group-row="${firstKey}"]`).length).toBeGreaterThan(0);

    firstHeader.querySelector<HTMLButtonElement>('[data-gallery-group-toggle="true"]')!.click();
    await nextTick();
    expect(
      host
        .querySelector<HTMLElement>(`[data-gallery-group-key="${firstKey}"]`)
        ?.getAttribute('data-gallery-group-collapsed')
    ).toBe('true');
    expect(host.querySelectorAll(`[data-gallery-group-row="${firstKey}"]`).length).toBe(0);

    // 点击展开分组内的卡片仍可正常打开详情
    const anyCard = host.querySelector<HTMLElement>('.base-gallery__card[data-gallery-card-row-id]')!;
    anyCard.click();
    await nextTick();
    expect(openedRowIds).toHaveLength(1);

    // 配置条可见分组选择器，切换为不分组后恢复平铺画廊
    expect(host.querySelector('[data-gallery-group-select="true"]')).not.toBeNull();
    groupColRef.value = null;
    await vi.waitFor(() => {
      expect(host.querySelectorAll('[data-gallery-group-header="true"]').length).toBe(0);
      expect(host.querySelectorAll('.base-gallery__card').length).toBeGreaterThan(0);
    });
  });
});

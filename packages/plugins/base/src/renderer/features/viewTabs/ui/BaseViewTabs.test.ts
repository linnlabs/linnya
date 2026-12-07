// @vitest-environment jsdom
import { SHARED_COMPONENT_LOCALIZATION_PORT_KEY } from '@linnya/renderer-ui/localization';
import { createApp, h, nextTick, ref } from 'vue';
import { describe, expect, it } from 'vitest';
import type {
  BaseViewTabItem,
  BaseViewTabKind,
  BaseViewTabRenamePayload,
} from '../definitions/viewTabsTypes';
import BaseViewTabs from './BaseViewTabs.vue';

describe('BaseViewTabs', () => {
  const initialViews: readonly BaseViewTabItem[] = [
    { id: 'v_grid', name: '全部任务', type: 'grid' },
    { id: 'v_board', name: '状态看板', type: 'kanban' },
    { id: 'v_gallery', name: '素材画廊', type: 'gallery' },
  ];

  it('支持切换页签、当前页签菜单（就地重命名/复制/删除）与末尾加号新建指定类型视图，且纯派发事件', async () => {
    const activeId = ref('v_grid');
    const selected: string[] = [];
    const created: BaseViewTabKind[] = [];
    const renamed: BaseViewTabRenamePayload[] = [];
    const duplicated: string[] = [];
    const deleted: string[] = [];

    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(BaseViewTabs, {
          views: initialViews,
          activeViewId: activeId.value,
          onSelect: (id: string) => {
            selected.push(id);
            activeId.value = id;
          },
          onCreate: (kind: BaseViewTabKind) => created.push(kind),
          onRename: (payload: BaseViewTabRenamePayload) => renamed.push(payload),
          onDuplicate: (id: string) => duplicated.push(id),
          onDelete: (id: string) => deleted.push(id),
        }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_k, fallback) => fallback,
    });

    try {
      app.mount(host);
      await nextTick();

      // 1. 仅当前页签显示菜单钮；切换页签派发 select 事件。
      expect(host.querySelector('[data-view-tab-menu="v_grid"]')).not.toBeNull();
      expect(host.querySelector('[data-view-tab-menu="v_board"]')).toBeNull();

      host.querySelector<HTMLButtonElement>('[data-view-tab-trigger="v_board"]')?.click();
      await nextTick();
      expect(selected).toEqual(['v_board']);
      expect(host.querySelector('[data-view-tab-menu="v_board"]')).not.toBeNull();

      // 2. 打开当前页签菜单 -> 重命名 -> 使用 InlineTextInput 就地输入并回车提交。
      host.querySelector<HTMLButtonElement>('[data-view-tab-menu="v_board"]')?.click();
      await nextTick();
      const renameItem = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]')).find(
        el => el.textContent?.trim() === '重命名'
      );
      expect(renameItem).not.toBeUndefined();
      renameItem?.click();
      await nextTick();

      const inlineInput = host.querySelector<HTMLInputElement>('[data-view-tab-rename-input="true"]');
      expect(inlineInput).not.toBeNull();
      expect(inlineInput?.value).toBe('状态看板');
      inlineInput!.value = '迭代推进看板';
      inlineInput!.dispatchEvent(new Event('input', { bubbles: true }));
      inlineInput!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await nextTick();
      expect(renamed).toEqual([{ viewId: 'v_board', name: '迭代推进看板' }]);
      expect(host.querySelector('[data-view-tab-rename-input="true"]')).toBeNull();

      // 3. 当前页签菜单 -> 复制与删除均只派发事件。
      host.querySelector<HTMLButtonElement>('[data-view-tab-menu="v_board"]')?.click();
      await nextTick();
      Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]'))
        .find(el => el.textContent?.trim() === '复制')
        ?.click();
      await nextTick();
      expect(duplicated).toEqual(['v_board']);

      host.querySelector<HTMLButtonElement>('[data-view-tab-menu="v_board"]')?.click();
      await nextTick();
      Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]'))
        .find(el => el.textContent?.trim() === '删除')
        ?.click();
      await nextTick();
      expect(deleted).toEqual(['v_board']);

      // 4. 末尾 “＋” 打开类型菜单，选择画廊视图派发 create('gallery')。
      host.querySelector<HTMLButtonElement>('[data-view-tabs-add="true"]')?.click();
      await nextTick();
      const galleryOption = Array.from(
        document.querySelectorAll<HTMLElement>('[role="menuitem"]')
      ).find(el => el.textContent?.trim() === '画廊视图');
      expect(galleryOption).not.toBeUndefined();
      galleryOption?.click();
      await nextTick();
      expect(created).toEqual(['gallery']);
    } finally {
      app.unmount();
      host.remove();
    }
  });

  it('只有一个视图且未开启 canDeleteLast 时，删除菜单项处于禁用状态，且 Esc 取消就地重命名不派发事件', async () => {
    const renamed: BaseViewTabRenamePayload[] = [];
    const deleted: string[] = [];
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(BaseViewTabs, {
          views: [{ id: 'v_only', name: '默认视图', type: 'grid' }],
          activeViewId: 'v_only',
          onRename: (payload: BaseViewTabRenamePayload) => renamed.push(payload),
          onDelete: (id: string) => deleted.push(id),
        }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_k, fallback) => fallback,
    });

    try {
      app.mount(host);
      await nextTick();

      host.querySelector<HTMLButtonElement>('[data-view-tab-menu="v_only"]')?.click();
      await nextTick();
      const deleteItem = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]')).find(
        el => el.textContent?.trim() === '删除'
      );
      expect(deleteItem?.getAttribute('aria-disabled')).toBe('true');
      deleteItem?.click();
      await nextTick();
      expect(deleted).toEqual([]);

      // 双击当前页签进入就地重命名，按 Esc 取消不触发 rename 事件。
      host
        .querySelector<HTMLButtonElement>('[data-view-tab-trigger="v_only"]')
        ?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      await nextTick();
      const input = host.querySelector<HTMLInputElement>('[data-view-tab-rename-input="true"]')!;
      input.value = '临时名字';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await nextTick();
      expect(renamed).toEqual([]);
      expect(host.querySelector('[data-view-tab-rename-input="true"]')).toBeNull();
    } finally {
      app.unmount();
      host.remove();
    }
  });
});

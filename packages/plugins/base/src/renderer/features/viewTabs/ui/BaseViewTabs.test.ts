// @vitest-environment jsdom
import { SHARED_COMPONENT_LOCALIZATION_PORT_KEY } from '@linnya/renderer-ui/localization';
import { createApp, h, nextTick, ref } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import type {
  BaseViewTabItem,
  BaseViewTabKind,
  BaseViewTabRenamePayload,
} from '../definitions/viewTabsTypes';
import { reorderViewIds, resolveTabDropTarget } from '../functions/viewTabReorder';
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

      // 0. 表格与看板页签使用新图标，不再复用 TableIcon / DistributeIcon。
      expect(
        host.querySelector('[data-view-tab="v_grid"] [data-icon="multitable"]')
      ).not.toBeNull();
      expect(host.querySelector('[data-view-tab="v_board"] [data-icon="board"]')).not.toBeNull();
      expect(host.querySelector('[data-icon="table"], [data-icon="distribute"]')).toBeNull();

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
      const deleteMenuItem = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]')).find(
        el => el.textContent?.trim() === '删除'
      );
      expect(deleteMenuItem?.classList.contains('linnya-ui-is-danger')).toBe(true);
      deleteMenuItem?.click();
      await nextTick();
      // 删视图不可撤回：先弹 AlertDialog 确认，取消不删，确认才派发 delete。
      expect(deleted).toEqual([]);
      const cancelBtn = Array.from(document.querySelectorAll<HTMLButtonElement>('.alert-dialog-action')).find(
        btn => btn.textContent?.trim() === '取消'
      );
      expect(cancelBtn).toBeDefined();
      cancelBtn!.click();
      await nextTick();
      expect(deleted).toEqual([]);

      host.querySelector<HTMLButtonElement>('[data-view-tab-menu="v_board"]')?.click();
      await nextTick();
      Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]'))
        .find(el => el.textContent?.trim() === '删除')
        ?.click();
      await nextTick();
      const confirmDeleteBtn = Array.from(
        document.querySelectorAll<HTMLButtonElement>('.alert-dialog-action')
      ).find(btn => btn.textContent?.trim() === '删除视图');
      expect(confirmDeleteBtn).toBeDefined();
      confirmDeleteBtn!.click();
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

  it('支持拖动页签换序并派发完整新顺序，未跨过阈值时保持普通点击切换', async () => {
    const views = ref<readonly BaseViewTabItem[]>([...initialViews]);
    const activeId = ref('v_grid');
    const selected: string[] = [];
    const reordered: (readonly string[])[] = [];

    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(BaseViewTabs, {
          views: views.value,
          activeViewId: activeId.value,
          onSelect: (id: string) => {
            selected.push(id);
            activeId.value = id;
          },
          onReorder: (ids: readonly string[]) => {
            reordered.push(ids);
            const byId = new Map(views.value.map(v => [v.id, v] as const));
            views.value = ids.map(id => byId.get(id)!);
          },
        }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_k, fallback) => fallback,
    });

    function mockTabGeometry() {
      const tabs = Array.from(host.querySelectorAll<HTMLElement>('[data-view-tab]'));
      tabs.forEach((tab, idx) => {
        const left = idx * 100;
        vi.spyOn(tab, 'getBoundingClientRect').mockReturnValue({
          left,
          right: left + 96,
          top: 0,
          bottom: 28,
          width: 96,
          height: 28,
          x: left,
          y: 0,
          toJSON: () => ({}),
        });
      });
    }

    const createPointer = (type: string, init: MouseEventInit & { pointerId?: number; isPrimary?: boolean }) => {
      const ev = new MouseEvent(type, { bubbles: true, cancelable: true, ...init });
      Object.defineProperty(ev, 'pointerId', { value: init.pointerId ?? 1 });
      Object.defineProperty(ev, 'isPrimary', { value: init.isPrimary ?? true });
      return ev;
    };

    try {
      app.mount(host);
      await nextTick();
      mockTabGeometry();

      // 1. 拖动首个页签 v_grid 越过第三个页签 v_gallery 中点，派发新顺序并抑制尾部 click。
      const gridTrigger = host.querySelector<HTMLButtonElement>('[data-view-tab-trigger="v_grid"]')!;
      gridTrigger.dispatchEvent(createPointer('pointerdown', { button: 0, clientX: 40, clientY: 14 }));
      window.dispatchEvent(createPointer('pointermove', { clientX: 270, clientY: 14 }));
      await nextTick();

      expect(
        host.querySelector('[data-view-tab="v_grid"]')?.getAttribute('data-view-tab-dragging')
      ).toBe('true');
      expect(
        host.querySelector('[data-view-tab="v_gallery"]')?.getAttribute('data-view-tab-drop')
      ).toBe('after');

      window.dispatchEvent(createPointer('pointerup', { clientX: 270, clientY: 14 }));
      gridTrigger.click();
      await nextTick();

      expect(reordered).toEqual([['v_board', 'v_gallery', 'v_grid']]);
      expect(selected).toEqual([]);

      // 2. 拖动末尾页签到最左侧前，支持右向左换序。
      mockTabGeometry();
      const movedGridTrigger = host.querySelector<HTMLButtonElement>(
        '[data-view-tab-trigger="v_grid"]'
      )!;
      movedGridTrigger.dispatchEvent(
        createPointer('pointerdown', { button: 0, clientX: 240, clientY: 14 })
      );
      window.dispatchEvent(createPointer('pointermove', { clientX: 15, clientY: 14 }));
      window.dispatchEvent(createPointer('pointerup', { clientX: 15, clientY: 14 }));
      await nextTick();

      expect(reordered).toEqual([
        ['v_board', 'v_gallery', 'v_grid'],
        ['v_grid', 'v_board', 'v_gallery'],
      ]);

      // 3. Alt+ArrowRight 键盘换序。
      const firstTrigger = host.querySelector<HTMLButtonElement>('[data-view-tab-trigger="v_grid"]')!;
      firstTrigger.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowRight', altKey: true, bubbles: true })
      );
      await nextTick();
      expect(reordered[2]).toEqual(['v_board', 'v_grid', 'v_gallery']);

      // 4. 轻点（未超拖动阈值）仍正常切换选中。
      const galleryTrigger = host.querySelector<HTMLButtonElement>(
        '[data-view-tab-trigger="v_gallery"]'
      )!;
      galleryTrigger.dispatchEvent(
        createPointer('pointerdown', { button: 0, clientX: 220, clientY: 14 })
      );
      window.dispatchEvent(createPointer('pointermove', { clientX: 222, clientY: 14 }));
      window.dispatchEvent(createPointer('pointerup', { clientX: 222, clientY: 14 }));
      galleryTrigger.click();
      await nextTick();
      expect(selected).toEqual(['v_gallery']);
    } finally {
      app.unmount();
      host.remove();
    }
  });

  it('reorderViewIds 与 resolveTabDropTarget 对原位落点返回 null', () => {
    expect(reorderViewIds(['a', 'b', 'c'], 'a', 'b', 'before')).toBeNull();
    expect(reorderViewIds(['a', 'b', 'c'], 'a', 'b', 'after')).toEqual(['b', 'a', 'c']);
    expect(
      resolveTabDropTarget(
        [
          { id: 'a', left: 0, right: 90 },
          { id: 'b', left: 100, right: 190 },
          { id: 'c', left: 200, right: 290 },
        ],
        'a',
        110
      )
    ).toBeNull();
    expect(
      resolveTabDropTarget(
        [
          { id: 'a', left: 0, right: 90 },
          { id: 'b', left: 100, right: 190 },
          { id: 'c', left: 200, right: 290 },
        ],
        'a',
        170
      )
    ).toEqual({ targetId: 'b', placement: 'after' });
  });
});

// @vitest-environment jsdom
import { SHARED_COMPONENT_LOCALIZATION_PORT_KEY } from '@linnya/renderer-ui/localization';
import { describe, expect, it } from 'vitest';
import { createApp, h, nextTick, ref } from 'vue';
import type { BaseGridColumn } from '../definitions/gridTypes';
import type { GridOpenColumnMenu } from '../orchestration/useGridColumnMenu';
import BaseGridColumnMenu from './BaseGridColumnMenu.vue';
import BaseGridRowMenu, { type GridOpenRowMenu } from './BaseGridRowMenu.vue';

function provideTestLocalization(app: ReturnType<typeof createApp>): void {
  app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
    message: (_key: string, fallback: string) => fallback,
  });
}

describe('BaseGridActionMenus (CustomSelect action menu contract)', () => {
  it('列头菜单使用 CustomSelect 动作菜单，分组标题与分隔线按合同输出，删除项带 danger 变体排在最后一组，Esc 关菜单并还焦点', async () => {
    const host = document.createElement('div');
    const mountRoot = document.createElement('div');
    document.body.appendChild(host);
    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.textContent = '状态列头';
    host.appendChild(trigger);
    host.appendChild(mountRoot);
    trigger.focus();

    const column: BaseGridColumn = {
      id: 'c_status',
      label: '状态',
      type: 'status',
      width: 140,
      options: [{ id: 'opt_todo', name: '待办', category: 'todo' }],
    };

    const openMenu = ref<GridOpenColumnMenu | null>({
      kind: 'column',
      column,
      isTitleColumn: false,
      anchorEl: trigger,
    });
    const triggered: string[] = [];

    const app = createApp({
      setup() {
        return () =>
          h(BaseGridColumnMenu, {
            openMenu: openMenu.value,
            queryActions: [
              { id: 'sortAsc', label: '按此列升序排序' },
              { id: 'filterBy', label: '按此列筛选', active: true },
            ],
            columnActions: [
              { id: 'rename', label: '重命名列' },
              { id: 'hide', label: '隐藏此列' },
              { id: 'delete', label: '删除此列', danger: true },
            ],
            hiddenColumns: [],
            canChangeChoiceDisplay: true,
            canCreateAiColumn: true,
            onClose: () => {
              openMenu.value = null;
            },
            onSelectColumnAction: action => triggered.push(`action:${action}`),
            onSelectQueryAction: action => triggered.push(`query:${action}`),
          });
      },
    });
    provideTestLocalization(app);

    try {
      app.mount(mountRoot);
      await nextTick();
      await nextTick();

      const panel = document.body.querySelector<HTMLElement>('[data-column-menu-panel="true"]');
      expect(panel).not.toBeNull();
      const menu = panel!.querySelector<HTMLElement>('[role="menu"]');
      expect(menu).not.toBeNull();
      expect(panel!.querySelector('.linnya-nav-list')).toBeNull();

      const items = Array.from(menu!.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
      expect(items.length).toBeGreaterThan(5);

      // 删除此列必须带 danger 样式且位于整个菜单最后一项，且前面有分隔线
      const lastItem = items[items.length - 1]!;
      expect(lastItem.classList.contains('base-grid__menu-opt--action-delete')).toBe(true);
      expect(lastItem.classList.contains('is-danger')).toBe(true);
      expect(lastItem.previousElementSibling?.getAttribute('role')).toBe('separator');

      // 包含分组标题（显示方式 / 自动生成）
      const groupTitles = Array.from(menu!.querySelectorAll<HTMLElement>('[role="presentation"]'));
      expect(groupTitles.length).toBeGreaterThanOrEqual(2);

      // 方向键可在菜单项之间移动焦点
      items[0]!.focus();
      menu!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      await nextTick();
      expect(document.activeElement).toBe(items[1]);

      // Esc 关闭菜单并将焦点还给触发按钮
      items[1]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await nextTick();
      await nextTick();
      expect(openMenu.value).toBeNull();
      expect(document.activeElement).toBe(trigger);
    } finally {
      app.unmount();
      host.remove();
    }
  });

  it('行菜单使用 CustomSelect 动作菜单，删除项在分隔线后的最后一组，右键打开按 Esc 同样关闭并归还焦点', async () => {
    const host = document.createElement('div');
    const mountRoot = document.createElement('div');
    document.body.appendChild(host);
    const viewport = document.createElement('div');
    viewport.tabIndex = 0;
    host.appendChild(viewport);
    host.appendChild(mountRoot);
    viewport.focus();

    const openMenu = ref<GridOpenRowMenu | null>({
      rowIndex: 0,
      rowId: 'r0',
      anchorEl: null,
      point: { x: 240, y: 180 },
      deleteRowCount: 3,
    });
    const actions: string[] = [];

    const app = createApp({
      setup() {
        return () =>
          h(BaseGridRowMenu, {
            openMenu: openMenu.value,
            canDuplicate: true,
            canInsertRows: true,
            canDeleteRows: true,
            onClose: () => {
              openMenu.value = null;
            },
            onSelectAction: action => actions.push(action),
          });
      },
    });
    provideTestLocalization(app);

    try {
      app.mount(mountRoot);
      await nextTick();
      await nextTick();

      const panel = document.body.querySelector<HTMLElement>('[data-row-menu-panel="true"]');
      expect(panel).not.toBeNull();
      const menu = panel!.querySelector<HTMLElement>('[role="menu"]');
      expect(menu).not.toBeNull();

      const items = Array.from(menu!.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
      expect(items).toHaveLength(4);
      const deleteItem = items[items.length - 1]!;
      expect(deleteItem.classList.contains('base-grid__menu-opt--row-delete')).toBe(true);
      expect(deleteItem.classList.contains('is-danger')).toBe(true);
      expect(deleteItem.previousElementSibling?.getAttribute('role')).toBe('separator');

      // Esc 关闭右键菜单并将焦点归还打开前聚焦的网格视口
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await nextTick();
      await nextTick();
      expect(openMenu.value).toBeNull();
      expect(document.activeElement).toBe(viewport);
    } finally {
      app.unmount();
      host.remove();
    }
  });
});

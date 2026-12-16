// @vitest-environment jsdom
import { SHARED_COMPONENT_LOCALIZATION_PORT_KEY } from '@linnya/renderer-ui/localization';
import { describe, expect, it } from 'vitest';
import { createApp, h, nextTick, ref } from 'vue';
import type { BaseGridColumn } from '../definitions/gridTypes';
import type { GridOpenColumnMenu } from '../definitions/columnMenuTypes';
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
      columnIndex: 1,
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
              { id: 'sortAsc', label: '升序', active: true },
              { id: 'sortDesc', label: '降序' },
              { id: 'filterBy', label: '按此列筛选' },
              { id: 'groupBy', label: '按此列分组' },
            ],
            columnActions: [
              { id: 'edit', label: '编辑列' },
              { id: 'insertLeft', label: '左侧插入' },
              { id: 'insertRight', label: '右侧插入' },
              { id: 'duplicate', label: '复制列' },
              { id: 'hide', label: '隐藏列' },
              { id: 'freeze', label: '冻结到此列' },
              { id: 'delete', label: '删除列', danger: true },
            ],
            hiddenColumns: [],
            canCreateAiColumn: true,
            onClose: () => {
              openMenu.value = null;
            },
            onSelectColumnAction: action => triggered.push(`action:${action}`),
            onSelectQueryAction: action => triggered.push(`query:${action}`),
            onSelectGenerationAction: action => triggered.push(`gen:${action}`),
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

      // 菜单项不带图标
      expect(menu!.querySelectorAll('.option-icon')).toHaveLength(0);

      const items = Array.from(menu!.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
      // 状态列的专属项（显示方式、编辑选项）在最上面一组。
      expect(items.map(el => el.textContent?.trim())).toEqual([
        '显示方式',
        '编辑选项…',
        '编辑列',
        '左侧插入',
        '右侧插入',
        '复制列',
        '隐藏列',
        '冻结到此列',
        '升序',
        '降序',
        '按此列筛选',
        '按此列分组',
        '根据此列生成',
        '删除列',
      ]);

      // 7 组由 6 条分隔线隔开
      expect(menu!.querySelectorAll('[role="separator"]')).toHaveLength(6);

      // 根据此列生成是带子菜单的父项
      const genItem = menu!.querySelector<HTMLButtonElement>('.base-grid__menu-opt--gen-submenu')!;
      expect(genItem.getAttribute('aria-haspopup')).toBe('menu');

      // 删除列必须带 danger 样式且位于整个菜单最后一项，且前面有分隔线
      const lastItem = items[items.length - 1]!;
      expect(lastItem.classList.contains('base-grid__menu-opt--action-delete')).toBe(true);
      expect(lastItem.classList.contains('linnya-ui-is-danger')).toBe(true);
      expect(lastItem.previousElementSibling?.getAttribute('role')).toBe('separator');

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

  it.for([
    // [列类型, 是否有“根据此列生成”子菜单, 列出的生成动作]
    ['text', true, ['createText', 'createImage']],
    ['status', true, ['createText', 'createImage']],
    ['image', false, ['createImage']],
    ['checkbox', false, []],
    ['number', false, []],
    ['relation', false, []],
  ] as const)(
    '列头菜单按列类型决定能否根据此列生成：%s',
    async ([type, hasSubmenu, actions]) => {
      const host = document.createElement('div');
      document.body.appendChild(host);
      const trigger = document.createElement('button');
      host.appendChild(trigger);
      const mountRoot = document.createElement('div');
      host.appendChild(mountRoot);
      const column: BaseGridColumn = { id: 'c1', label: '依据', type, width: 140 };
      const triggered: string[] = [];
      const app = createApp({
        setup: () => () =>
          h(BaseGridColumnMenu, {
            openMenu: {
              kind: 'column',
              column,
              columnIndex: 1,
              isTitleColumn: false,
              anchorEl: trigger,
            } satisfies GridOpenColumnMenu,
            columnActions: [{ id: 'edit', label: '编辑列' }],
            canCreateAiColumn: true,
            onSelectGenerationAction: action => triggered.push(action),
          }),
      });
      provideTestLocalization(app);
      try {
        app.mount(mountRoot);
        await nextTick();
        await nextTick();
        const submenu = document.querySelector<HTMLElement>('.base-grid__menu-opt--gen-submenu');
        expect(submenu !== null).toBe(hasSubmenu);
        submenu?.click();
        await nextTick();
        const offered = (['createText', 'createImage'] as const).filter(
          id => document.querySelector(`.base-grid__menu-opt--gen-${id}`) !== null
        );
        expect(offered).toEqual(actions);
        if (type === 'image') {
          const item = document.querySelector<HTMLElement>('.base-grid__menu-opt--gen-createImage');
          expect(item?.textContent?.trim()).toBe('生成图片');
          item?.click();
          expect(triggered).toEqual(['createImage']);
        }
      } finally {
        app.unmount();
        host.remove();
      }
    }
  );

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
      // 行菜单与其他菜单一致，全部不带图标
      expect(menu!.querySelectorAll('.option-icon')).toHaveLength(0);
      const deleteItem = items[items.length - 1]!;
      expect(deleteItem.classList.contains('base-grid__menu-opt--row-delete')).toBe(true);
      expect(deleteItem.classList.contains('linnya-ui-is-danger')).toBe(true);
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

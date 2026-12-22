// @vitest-environment jsdom
import { SHARED_COMPONENT_LOCALIZATION_PORT_KEY } from '@linnya/renderer-ui/localization';
import type { BaseRowWindow, BaseRowWindowSource, BaseWindowRow } from '@plugin/base/shared';
import { createApp, h, nextTick, ref, shallowRef } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import { BaseGridViewToolbar, type BaseGridColumn, type BaseGridTableSource } from '../../grid';
import type { BaseGalleryExposedHandle } from '../definitions/galleryTypes';
import BaseGalleryView from './BaseGalleryView.vue';

const COLUMNS: readonly BaseGridColumn[] = [
  { id: 'c0', label: '任务', type: 'text', width: 200 },
  {
    id: 'c1',
    label: '状态',
    type: 'status',
    width: 120,
    options: [{ id: 'st_doing', name: '进行中', color: 'blue', category: 'doing' }],
  },
  { id: 'c2', label: '封面', type: 'image', width: 120 },
  { id: 'c3', label: '预算', type: 'number', width: 100 },
];

function createSyntheticGallerySource(totalCount: number): {
  source: BaseRowWindowSource;
  readCount: () => number;
} {
  let reads = 0;
  const source: BaseRowWindowSource = {
    async count() {
      return totalCount;
    },
    async locate() {
      return 0;
    },
    async readWindow(request): Promise<BaseRowWindow> {
      reads += 1;
      const start = request.window.kind === 'range' ? request.window.start : 0;
      const limit = request.window.limit;
      const rows: BaseWindowRow[] = [];
      const end = Math.min(totalCount, start + limit);
      for (let i = start; i < end; i += 1) {
        rows.push({
          rowId: `r_${i}`,
          version: 1,
          cells: {
            c0: `设计稿 #${i}`,
            c1: 'st_doing',
            // 每 3 张里第 1 张单图、第 2 张三图（显式选中第 2 张作为封面）、第 3 张无图（占位图）
            c2:
              i % 3 === 0
                ? { kind: 'assets', assetIds: [`asset_${i}`] }
                : i % 3 === 1
                  ? {
                      kind: 'assets',
                      assetIds: [`asset_${i}_a`, `asset_${i}_b`, `asset_${i}_c`],
                      selectedAssetId: `asset_${i}_b`,
                    }
                  : null,
            c3: (i + 1) * 1000,
          },
        });
      }
      return { start, rows, nextCursor: null };
    },
    async writeCell() {
      return {
        ok: true,
        result: { rowId: 'r_0', columnId: 'c0', version: 2 },
      };
    },
    subscribe() {
      return () => undefined;
    },
  };
  return { source, readCount: () => reads };
}

describe('BaseGalleryView', () => {
  it('10 万行仅挂载当前视口卡片，展示封面图、多图角标与无图占位，并能跳到末尾', async () => {
    const fixture = createSyntheticGallerySource(100_000);
    const table: BaseGridTableSource = {
      containerId: 'tbl_gallery_100k',
      columnIds: COLUMNS.map(col => col.id),
      source: fixture.source,
      resolveAssetUrl: id => `data:image/svg+xml,<svg id="${id}"/>`,
    };

    const viewRef = ref<BaseGalleryExposedHandle | null>(null);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(BaseGalleryView, {
          titleColumnId: 'c0',
          ref: viewRef,
          table,
          columns: COLUMNS,
          cardColumnIds: ['c1', 'c3'],
          prefetchEnabled: false,
        }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_key, fallback) => fallback,
    });

    try {
      vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(1080);
      vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(640);
      app.mount(host);
      await nextTick();

      await vi.waitFor(() => {
        expect(host.querySelector('[data-gallery-card-row-id="r_0"]')).not.toBeNull();
      });

      const handle = viewRef.value!;
      handle.focusContent();
      expect(document.activeElement).toBe(host.querySelector('.base-gallery'));
      const metrics = handle.getScrollMetrics();
      expect(metrics.totalRows).toBe(100_000);
      expect(metrics.mountedCards).toBeGreaterThan(0);
      expect(metrics.mountedCards).toBeLessThan(60);
      expect(fixture.readCount()).toBeLessThanOrEqual(2);

      // 第 0 张有封面图
      const card0 = host.querySelector<HTMLElement>('[data-gallery-card-index="0"]')!;
      expect(card0.querySelector('img.base-gallery__cover-img')).not.toBeNull();
      expect(card0.querySelector('[data-gallery-cover-badge]')).toBeNull();

      // 第 1 张有 3 张图 -> 封面优先取 selectedAssetId 且显示 +2 角标
      const card1 = host.querySelector<HTMLElement>('[data-gallery-card-index="1"]')!;
      expect(card1.querySelector('img.base-gallery__cover-img')?.getAttribute('src')).toContain(
        'asset_1_b'
      );
      expect(card1.querySelector('[data-gallery-cover-badge]')?.textContent?.trim()).toBe('+2');

      // 第 2 张无图 -> 显示干净占位
      const card2 = host.querySelector<HTMLElement>('[data-gallery-card-index="2"]')!;
      expect(card2.querySelector('[data-gallery-cover-placeholder]')).not.toBeNull();
      expect(card2.querySelector('img.base-gallery__cover-img')).toBeNull();

      // 跳转到末尾，确认能加载最后一条记录 r_99999
      handle.scrollToFraction(1);
      await vi.waitFor(() => {
        expect(host.querySelector('[data-gallery-card-row-id="r_99999"]')).not.toBeNull();
      });
      expect(handle.getScrollMetrics().visibleLastRow).toBe(99_999);
    } finally {
      app.unmount();
      host.remove();
      vi.restoreAllMocks();
    }
  });

  it('点击或按回车打开详情，支持方向键移动并派发配置更新事件', async () => {
    const fixture = createSyntheticGallerySource(20);
    const table: BaseGridTableSource = {
      containerId: 'tbl_gallery_small',
      columnIds: COLUMNS.map(col => col.id),
      source: fixture.source,
      resolveAssetUrl: id => `data:image/svg+xml,<svg id="${id}"/>`,
    };
    const openedDetails: string[] = [];
    const emittedFields: (readonly string[])[] = [];
    const emittedCovers: (string | null)[] = [];

    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(BaseGalleryView, {
          titleColumnId: 'c0',
          table,
          columns: COLUMNS,
          cardColumnIds: ['c1'],
          prefetchEnabled: false,
          onOpenRowDetail: (id: string) => openedDetails.push(id),
          'onUpdate:cardColumnIds': (ids: readonly string[]) => emittedFields.push(ids),
          'onUpdate:coverColumnId': (id: string | null) => emittedCovers.push(id),
        }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_key, fallback) => fallback,
    });

    try {
      vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(1080);
      vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(640);
      app.mount(host);
      await nextTick();

      await vi.waitFor(() => {
        expect(host.querySelector('[data-gallery-card-row-id="r_0"]')).not.toBeNull();
      });

      const card0 = host.querySelector<HTMLElement>('[data-gallery-card-index="0"]')!;
      card0.click();
      await nextTick();
      expect(openedDetails).toEqual(['r_0']);

      card0.focus();
      card0.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      await nextTick();
      expect((document.activeElement as HTMLElement | null)?.dataset.galleryCardIndex).toBe('1');

      document.activeElement?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
      );
      await nextTick();
      expect(openedDetails).toEqual(['r_0', 'r_1']);

      // 通过配置条勾选额外卡片字段 c3，点击封面清除按钮发出 null
      host.querySelector<HTMLButtonElement>('[data-gallery-fields-trigger="true"]')?.click();
      await nextTick();
      document.querySelector<HTMLElement>('[data-gallery-field-toggle="c3"]')?.click();
      await nextTick();
      expect(emittedFields).toEqual([['c1', 'c3']]);

      host.querySelector<HTMLButtonElement>('.linnya-ui-filter-menu__clear')?.click();
      await nextTick();
      expect(emittedCovers).toEqual([null]);
    } finally {
      app.unmount();
      host.remove();
      vi.restoreAllMocks();
    }
  });

  it('无封面配置（coverColumnId = null）时不渲染封面区', async () => {
    const fixture = createSyntheticGallerySource(6);
    const table: BaseGridTableSource = {
      containerId: 'tbl_gallery_nocover',
      columnIds: COLUMNS.map(col => col.id),
      source: fixture.source,
    };

    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(BaseGalleryView, {
          titleColumnId: 'c0',
          table,
          columns: COLUMNS,
          coverColumnId: null,
          prefetchEnabled: false,
        }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_key, fallback) => fallback,
    });

    try {
      vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(1080);
      vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(640);
      app.mount(host);
      await nextTick();

      await vi.waitFor(() => {
        expect(host.querySelector('[data-gallery-card-row-id="r_0"]')).not.toBeNull();
      });

      expect(host.querySelector('[data-gallery-card-cover]')).toBeNull();
      expect(host.querySelectorAll('.base-gallery__card')).toHaveLength(6);
    } finally {
      app.unmount();
      host.remove();
      vi.restoreAllMocks();
    }
  });

  it('有图片列但全部卡片都没有封面图时，不渲染封面区和「暂无图片」占位', async () => {
    const emptyCoverRows: readonly BaseWindowRow[] = [
      { rowId: 'e0', version: 1, cells: { c0: '卡片一', c1: 'st_doing', c2: null, c3: 100 } },
      {
        rowId: 'e1',
        version: 1,
        cells: { c0: '卡片二', c1: 'st_doing', c2: { kind: 'assets', assetIds: [] }, c3: 200 },
      },
      { rowId: 'e2', version: 1, cells: { c0: '卡片三', c1: 'st_doing', c2: null, c3: 300 } },
    ];
    const source: BaseRowWindowSource = {
      async count() {
        return emptyCoverRows.length;
      },
      async locate() {
        return 0;
      },
      async readWindow() {
        return { start: 0, rows: [...emptyCoverRows], nextCursor: null };
      },
      async statistics() {
        return {
          count: emptyCoverRows.length,
          columns: { c2: { filled: 0, unfilled: emptyCoverRows.length } },
        };
      },
      async writeCell() {
        return { ok: true, result: { rowId: 'e0', columnId: 'c0', version: 2 } };
      },
      subscribe() {
        return () => undefined;
      },
    };
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(BaseGalleryView, {
          titleColumnId: 'c0',
          table: {
            containerId: 'tbl_gallery_all_empty_covers',
            columnIds: COLUMNS.map(col => col.id),
            source,
          },
          columns: COLUMNS,
          prefetchEnabled: false,
        }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_key, fallback) => fallback,
    });

    try {
      vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(1080);
      vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(640);
      app.mount(host);
      await nextTick();

      await vi.waitFor(() => {
        expect(host.querySelector('[data-gallery-card-row-id="e0"]')).not.toBeNull();
      });

      expect(host.querySelectorAll('.base-gallery__card')).toHaveLength(3);
      expect(host.querySelector('[data-gallery-card-cover]')).toBeNull();
      expect(host.querySelector('[data-gallery-cover-placeholder]')).toBeNull();
    } finally {
      app.unmount();
      host.remove();
      vi.restoreAllMocks();
    }
  });

  it('不显示空值字段，11 个字段时截断上限并提示剩余项且行高留足标题与正文空间', async () => {
    const extraCols: BaseGridColumn[] = Array.from({ length: 11 }, (_, idx) => ({
      id: `f${idx}`,
      label: `属性${idx + 1}`,
      type: 'text',
      width: 120,
    }));
    const cols: readonly BaseGridColumn[] = [
      { id: 'c0', label: '名称', type: 'text', width: 180 },
      { id: 'c_img', label: '封面', type: 'image', width: 120 },
      ...extraCols,
    ];
    const source: BaseRowWindowSource = {
      async count() {
        return 2;
      },
      async locate() {
        return 0;
      },
      async readWindow() {
        return {
          start: 0,
          rows: [
            {
              rowId: 'g_full',
              version: 1,
              cells: {
                c0: '十一字段画廊卡',
                c_img: { kind: 'assets', assetIds: ['a1'] },
                ...Object.fromEntries(extraCols.map((c, i) => [c.id, `内容 ${i + 1}`])),
              },
            },
            {
              rowId: 'g_sparse',
              version: 1,
              cells: {
                c0: '空字段过滤卡',
                c_img: null,
                f0: '仅有一项',
                f1: '',
                f2: null,
              },
            },
          ],
          nextCursor: null,
        };
      },
      async writeCell() {
        return { ok: true, result: { rowId: 'g_full', columnId: 'c0', version: 2 } };
      },
      subscribe() {
        return () => {};
      },
    };

    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(BaseGalleryView, {
          titleColumnId: 'c0',
          table: {
            source,
            containerId: 'tbl_gallery_11',
            columnIds: cols.map(c => c.id),
            resolveAssetUrl: id => `data:image/svg+xml,<svg id="${id}"/>`,
          },
          columns: cols,
          cardColumnIds: extraCols.map(c => c.id),
          prefetchEnabled: false,
        }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_key, fallback) => fallback,
    });

    try {
      vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(1080);
      vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(700);
      app.mount(host);
      await nextTick();

      await vi.waitFor(() => {
        expect(host.querySelector('[data-gallery-card-row-id="g_full"]')).not.toBeNull();
        expect(host.querySelector('[data-gallery-card-row-id="g_sparse"]')).not.toBeNull();
      });

      const fullCard = host.querySelector<HTMLElement>('[data-gallery-card-row-id="g_full"]')!;
      expect(fullCard.querySelector('.base-gallery__title')?.textContent?.trim()).toBe('十一字段画廊卡');
      expect(fullCard.querySelectorAll('[data-gallery-card-field]')).toHaveLength(6);
      expect(fullCard.querySelector('[data-gallery-card-more]')?.textContent?.trim()).toBe('另有 5 个字段');

      const sparseCard = host.querySelector<HTMLElement>('[data-gallery-card-row-id="g_sparse"]')!;
      expect(sparseCard.querySelectorAll('[data-gallery-card-field]')).toHaveLength(1);
      expect(sparseCard.querySelector('[data-gallery-card-more]')).toBeNull();

      const rowEl = fullCard.closest<HTMLElement>('.base-gallery__row')!;
      expect(Number.parseInt(rowEl.style.height, 10)).toBeGreaterThanOrEqual(370);
    } finally {
      app.unmount();
      host.remove();
      vi.restoreAllMocks();
    }
  });

  it('复用筛选、排序、查找工具条且不显示行高和分组开关，支持查找跳转与高亮卡片', async () => {
    const rows = [
      { rowId: 'g0', version: 1, cells: { c0: '蓝调海报', c1: 10, c2: null, c3: 'opt_a' } },
      { rowId: 'g1', version: 1, cells: { c0: '暖光场景', c1: 20, c2: null, c3: 'opt_b' } },
      { rowId: 'g2', version: 1, cells: { c0: '蓝调角色', c1: 30, c2: null, c3: 'opt_a' } },
    ];
    const source: BaseRowWindowSource = {
      async count() {
        return rows.length;
      },
      async locate() {
        return 0;
      },
      async readWindow() {
        return { start: 0, rows, nextCursor: null };
      },
      async find(_q, search) {
        const q = search.text.trim().toLowerCase();
        const indices = rows.flatMap((r, idx) =>
          String(r.cells.c0 ?? '').toLowerCase().includes(q) ? [idx] : []
        );
        return { indices, version: { dataRevision: 1, definitionRevision: 1, orderRevision: 1 } };
      },
      subscribe() {
        return () => {};
      },
      async writeCell() {
        return { ok: true, result: { rowId: 'g0', columnId: 'c0', version: 2 } };
      },
    };
    const galleryRef = shallowRef<BaseGalleryExposedHandle | null>(null);
    const table: BaseGridTableSource = {
      containerId: 'tbl_gallery_find',
      columnIds: COLUMNS.map(c => c.id),
      source,
    };
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h('div', [
          h(BaseGridViewToolbar, {
            columns: COLUMNS,
            showGroup: false,
            findState: galleryRef.value?.getFindState(),
            'onFind:open': () => galleryRef.value?.openFind(),
            'onFind:close': () => galleryRef.value?.closeFind(),
            'onFind:query': (text: string) => galleryRef.value?.setFindQuery(text),
            'onFind:next': () => galleryRef.value?.nextFindMatch(),
            'onFind:prev': () => galleryRef.value?.prevFindMatch(),
          }),
          h(BaseGalleryView, {
            titleColumnId: 'c0',
            ref: inst => {
              galleryRef.value = inst as BaseGalleryExposedHandle | null;
            },
            table,
            columns: COLUMNS,
            coverColumnId: null,
            prefetchEnabled: false,
          }),
        ]),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_k, fallback) => fallback,
    });

    try {
      vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(1080);
      vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(640);
      app.mount(host);
      await nextTick();
      await vi.waitFor(() => {
        expect(host.querySelector('[data-gallery-card-row-id="g0"]')).not.toBeNull();
      });

      expect(host.querySelector('[data-toolbar-trigger="filter"]')).not.toBeNull();
      expect(host.querySelector('[data-toolbar-trigger="sort"]')).not.toBeNull();
      expect(host.querySelector('[data-toolbar-trigger="find"]')).not.toBeNull();
      expect(host.querySelector('[data-toolbar-row-height="true"]')).toBeNull();
      expect(host.querySelector('[data-toolbar-group-menu="true"]')).toBeNull();

      host.querySelector<HTMLButtonElement>('[data-toolbar-trigger="find"]')?.click();
      await nextTick();
      const input = host.querySelector<HTMLInputElement>('[data-toolbar-find-input="true"]')!;
      input.value = '蓝调';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await vi.waitFor(() => {
        expect(host.querySelector('[data-toolbar-find-counter="true"]')?.textContent?.trim()).toBe('1 / 2');
      });
      expect(
        host.querySelector('[data-gallery-card-row-id="g0"]')?.getAttribute('data-find-match')
      ).toBe('true');

      host.querySelector<HTMLButtonElement>('[data-toolbar-find-next="true"]')?.click();
      await nextTick();
      expect(host.querySelector('[data-toolbar-find-counter="true"]')?.textContent?.trim()).toBe('2 / 2');
      expect(
        host.querySelector('[data-gallery-card-row-id="g2"]')?.getAttribute('data-find-match')
      ).toBe('true');
    } finally {
      app.unmount();
      host.remove();
      vi.restoreAllMocks();
    }
  });

  it('卡片菜单提供共享记录动作（打开详情、复制记录、在下方新建记录、移入回收站），执行后更新并可撤销', async () => {
    const rows: Array<{
      rowId: string;
      version: number;
      cells: { c0: string; c1: number; c2: null; c3: string | null };
    }> = [{ rowId: 'g0', version: 1, cells: { c0: '画廊卡片一', c1: 10, c2: null, c3: 'opt_a' } }];
    const deleted = new Map<string, (typeof rows)[number]>();
    const opened: string[] = [];
    const source: BaseRowWindowSource = {
      async count() {
        return rows.length;
      },
      async locate() {
        return 0;
      },
      async readWindow() {
        return { start: 0, rows: [...rows], nextCursor: null };
      },
      subscribe() {
        return () => {};
      },
      async writeCell() {
        return { ok: true, result: { rowId: 'g0', columnId: 'c0', version: 2 } };
      },
      operations: {
        writeCells: vi.fn(async () => ({ ok: true as const, result: [] })),
        addRow: vi.fn(async () => {
          const created = {
            rowId: `g_new_${rows.length}`,
            version: 1,
            cells: { c0: '新记录', c1: 0, c2: null, c3: null },
          };
          rows.push(created);
          return { ok: true as const, result: { rowId: created.rowId, version: 1 } };
        }),
        duplicateRow: vi.fn(async req => {
          const orig = rows.find(r => r.rowId === req.rowId)!;
          const dup = { ...orig, rowId: 'g_dup', version: 1 };
          rows.push(dup);
          return { ok: true as const, result: { rowId: dup.rowId, version: 1 } };
        }),
        deleteRow: vi.fn(async req => {
          const idx = rows.findIndex(r => r.rowId === req.rowId);
          const [removed] = rows.splice(idx, 1);
          if (removed) deleted.set(removed.rowId, removed);
          return { ok: true as const, result: { rowId: req.rowId, version: req.expectedVersion + 1 } };
        }),
        restoreRows: vi.fn(async req => {
          const restored: Array<{ readonly rowId: string; readonly version: number }> = [];
          for (const item of req.rows) {
            const found = deleted.get(item.rowId);
            if (!found) continue;
            deleted.delete(item.rowId);
            rows.push(found);
            restored.push({ rowId: found.rowId, version: found.version + 1 });
          }
          return { ok: true as const, result: restored };
        }),
        moveRow: vi.fn(async req => ({ ok: true as const, result: { rowId: req.rowId, version: 2 } })),
        saveViewColumns: vi.fn(async () => ({ ok: true as const, result: { viewId: 'v1', revision: 2 } })),
      },
    };
    const galleryRef = shallowRef<BaseGalleryExposedHandle | null>(null);
    const table: BaseGridTableSource = {
      containerId: 'tbl_gallery_actions',
      columnIds: COLUMNS.map(c => c.id),
      source,
    };
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(BaseGalleryView, {
          titleColumnId: 'c0',
          ref: galleryRef,
          table,
          columns: COLUMNS,
          onOpenRowDetail: (id: string) => opened.push(id),
        }),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_k, fallback) => fallback,
    });

    try {
      vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(1080);
      vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(700);
      app.mount(host);
      await nextTick();
      await vi.waitFor(() => {
        expect(host.querySelector('[data-gallery-card-menu="g0"]')).not.toBeNull();
      });

      host.querySelector<HTMLButtonElement>('[data-gallery-card-menu="g0"]')!.click();
      await nextTick();
      const menuPanel = document.body.querySelector<HTMLElement>('[data-row-menu-panel="true"]')!;
      expect(menuPanel).not.toBeNull();
      const items = Array.from(menuPanel.querySelectorAll<HTMLElement>('[role="menuitem"]'));
      expect(items.map(el => el.textContent?.trim())).toEqual([
        '打开详情',
        '复制记录',
        '在下方新建记录',
        '移入回收站',
      ]);
      expect(items[items.length - 1]!.classList.contains('linnya-ui-is-danger')).toBe(true);

      // 点击“复制记录”
      items[1]!.click();
      await vi.waitFor(() => {
        expect(rows).toHaveLength(2);
      });
      expect(opened).toEqual([]);
      expect(galleryRef.value?.getUndoState().canUndo).toBe(true);

      // 撤销复制
      await galleryRef.value?.undo();
      await vi.waitFor(() => {
        expect(rows).toHaveLength(1);
      });
    } finally {
      app.unmount();
      host.remove();
      vi.restoreAllMocks();
    }
  });
});

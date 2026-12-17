// @vitest-environment jsdom
import { readRowsByQuery } from '../../rowWindowTransport/queryRowReader';
import type { JsonValue } from '@app/schemas';
import { DETAIL_PANE_CLASSES } from '@linnya/renderer-ui';
import { SHARED_COMPONENT_LOCALIZATION_PORT_KEY } from '@linnya/renderer-ui/localization';
import type { BaseRowWindowSource, BaseWindowRow } from '@plugin/base/shared';
import { computed, createApp, defineComponent, h, nextTick, ref } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import {
  BaseGrid,
  type BaseGridColumn,
  type BaseGridTableSource,
  type GridGroupSection,
} from '../../grid';
import { groupedDetail, resolveGroupKeyIdForCell } from '../../baseDocument/groupedDetail';
import { DETAIL_PRELOAD_FALLBACK_MS, useRecordDetailOpen } from '../orchestration/useRecordDetailOpen';
import BaseRecordDetailPanel from './BaseRecordDetailPanel.vue';

function createSharedFixture(initialRows: readonly BaseWindowRow[]) {
  const rows = initialRows.map(r => ({ ...r, cells: { ...r.cells } }));
  const writes: { readonly rowId: string; readonly columnId: string; readonly value: JsonValue }[] =
    [];

  const source: BaseRowWindowSource = {
    async readWindow(req) {
      const start = req.window.kind === 'range' ? req.window.start : 0;
      return {
        start,
        rows: rows.slice(start, start + req.window.limit).map(r => {
          const cells: Record<string, JsonValue> = {};
          for (const id of req.columnIds) cells[id] = r.cells[id] ?? null;
          return { ...r, cells };
        }),
        nextCursor: null,
      };
    },
    async count() {
      return rows.length;
    },
    async locate(_q, rowId) {
      const idx = rows.findIndex(r => r.rowId === rowId);
      return idx >= 0 ? idx : null;
    },
    async readBacklinks(_cid, rowId) {
      if (rowId === 'r0') return [{ id: 'r1', fieldId: 'c_rel' }];
      return [];
    },
    subscribe() {
      return () => {};
    },
    async writeCell(req) {
      const row = rows.find(r => r.rowId === req.rowId);
      if (!row) return { ok: false, code: 'not_found', message: 'not found' };
      row.version += 1;
      row.cells = { ...row.cells, [req.columnId]: req.value };
      writes.push({ rowId: req.rowId, columnId: req.columnId, value: req.value });
      return { ok: true, result: { rowId: row.rowId, columnId: req.columnId, version: row.version } };
    },
  };

  return { source, writes };
}

describe('BaseRecordDetailPanel with BaseGrid', () => {
  it('opens from row expand, uses DETAIL_PANE_CLASSES, edits hidden & visible fields with shared editors, navigates rows, and restores focus to original grid cell on Escape', async () => {
    const { source, writes } = createSharedFixture([
      {
        rowId: 'r0',
        version: 1,
        cells: {
          c0: '章节审校',
          c1: 1200,
          c2: '隐藏字段内容',
          c_date: '2026-12-01',
          c_chk: false,
          c_rel: null,
        },
        sources: {
          c0: { kind: 'user' },
          c1: { kind: 'run', runId: 'run_42' },
          c2: {
            kind: 'generation',
            modelId: 'linnya-writer',
            batchId: 'b_9',
            settingsRevision: 1,
            inputRevision: 1,
          },
        },
      },
      {
        rowId: 'r1',
        version: 1,
        cells: {
          c0: '下游任务',
          c1: 2400,
          c2: '另一条隐藏内容',
          c_date: '2026-12-02',
          c_chk: true,
          c_rel: null,
        },
      },
    ]);

    const visibleColumns: readonly BaseGridColumn[] = [
      { id: 'c0', label: '任务标题', type: 'text', width: 180 },
      { id: 'c1', label: '预算', type: 'number', width: 120 },
      { id: 'c_date', label: '截止日期', type: 'date', width: 126 },
      { id: 'c_chk', label: '已审核', type: 'checkbox', width: 80 },
    ];
    const hiddenColumns: readonly BaseGridColumn[] = [
      { id: 'c2', label: '内部说明', type: 'text', width: 160 },
      { id: 'c_rel', label: '前置任务', type: 'relation', width: 180 },
    ];
    const table: BaseGridTableSource = {
      source,
      containerId: 'tbl_detail',
      columnIds: visibleColumns.map(c => c.id),
      hiddenColumns,
      sorts: [],
    };

    const openRowId = ref<string | null>(null);
    const gridRef = ref<InstanceType<typeof BaseGrid> | null>(null);

    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h('div', { style: { display: 'flex' } }, [
          h(BaseGrid, {
            ref: gridRef,
            table,
            columns: visibleColumns,
            hiddenColumns,
            activeDetailRowId: openRowId.value,
            onOpenRowDetail: (id: string) => {
              openRowId.value = id;
            },
          }),
          h(BaseRecordDetailPanel, {
            titleColumnId: 'c0',
            table,
            tableRows: readRowsByQuery(table.source),
            rowId: openRowId.value,
            columns: visibleColumns,
            hiddenColumns,
            restoreFocus: () => {
              gridRef.value?.focusActiveCell();
            },
            onClose: () => {
              openRowId.value = null;
            },
            onSelectRow: (id: string) => {
              openRowId.value = id;
            },
          }),
        ]),
    });
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_key, fallback) => fallback,
    });

    try {
      vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(360);
      vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(800);
      vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(360);
      vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(800);
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 800,
        bottom: 360,
        width: 800,
        height: 360,
        toJSON: () => ({}),
      });

      app.mount(host);
      await nextTick();
      await vi.waitFor(() => {
        expect(host.querySelector('[data-row-id="r0"][data-column-id="c0"]')).not.toBeNull();
      });

      // 悬停第 0 行并点行首“展开”按钮打开右侧详情面板。
      const row0 = host.querySelector<HTMLElement>('.base-grid__row[data-row-index="0"]')!;
      row0.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
      await nextTick();
      const expandBtn = host.querySelector<HTMLButtonElement>(
        '[data-row-action="expand-detail"][data-row-id="r0"]'
      );
      expect(expandBtn).not.toBeNull();
      expandBtn?.click();
      await nextTick();

      await vi.waitFor(() => {
        expect(host.querySelector('[data-detail-title="true"]')?.textContent?.trim()).toBe('章节审校');
      });

      // 打开详情时，表格中对应行标出浅色选区底（data-detail-open="true"）。
      expect(
        host.querySelector('.base-grid__row[data-row-index="0"]')?.getAttribute('data-detail-open')
      ).toBe('true');
      expect(
        host.querySelector('.base-grid__row[data-row-index="1"]')?.getAttribute('data-detail-open')
      ).toBeNull();

      // 校验使用 @linnya/renderer-ui 的 DETAIL_PANE_CLASSES 外观原语，可见字段名前带列类型图标。
      const panel = host.querySelector<HTMLElement>('[data-record-detail-panel="true"]')!;
      expect(panel.classList.contains(DETAIL_PANE_CLASSES.root)).toBe(true);
      expect(panel.querySelector(`.${DETAIL_PANE_CLASSES.head}`)).not.toBeNull();
      expect(panel.querySelector(`.${DETAIL_PANE_CLASSES.title}`)).not.toBeNull();
      expect(panel.querySelector(`.${DETAIL_PANE_CLASSES.body}`)).not.toBeNull();
      expect(panel.querySelector(`.${DETAIL_PANE_CLASSES.section}`)).not.toBeNull();
      expect(panel.querySelector('[data-detail-field-id="c1"] [data-column-type-icon="number"]')).not.toBeNull();
      expect(panel.querySelector('[data-detail-field-id="c_date"] [data-column-type-icon="date"]')).not.toBeNull();

      // 日期字段与网格使用完全相同的 ASCII 短横线显示文字，不出现连接号。
      expect(
        panel.querySelector('[data-detail-field-id="c_date"] .base-grid__cell-date')?.textContent?.trim()
      ).toBe('2026-12-01');

      // 来源标记与网格一致：人工写入不标；顶部标题也不出现含糊的“人工”标签。
      expect(panel.querySelector('[data-detail-title-source="true"]')).toBeNull();

      // 隐藏列默认折叠到底部“2 个隐藏字段”按钮下，点开后完整呈现并支持来源悬停与编辑。
      expect(panel.querySelector('[data-detail-field-id="c2"]')).toBeNull();
      const hiddenToggle = panel.querySelector<HTMLButtonElement>('[data-detail-hidden-toggle="true"]')!;
      expect(hiddenToggle).not.toBeNull();
      expect(hiddenToggle.getAttribute('aria-expanded')).toBe('false');
      expect(hiddenToggle.textContent).toContain('2 个隐藏字段');

      hiddenToggle.click();
      await nextTick();
      expect(hiddenToggle.getAttribute('aria-expanded')).toBe('true');

      const hiddenField = panel.querySelector<HTMLElement>('[data-detail-field-id="c2"]')!;
      expect(hiddenField).not.toBeNull();
      expect(hiddenField.textContent).toContain('隐藏字段内容');
      expect(hiddenField.querySelector('[data-column-type-icon="text"]')).not.toBeNull();

      // 被引用列表显示 r1 经“前置任务”字段指向 r0。
      await vi.waitFor(() => {
        expect(panel.querySelector('[data-detail-backlink-row="r1"]')?.textContent).toContain(
          '下游任务'
        );
      });

      // 点击勾选列直接复用同一套编辑控制器切换值。
      panel.querySelector<HTMLElement>('[data-detail-value-trigger="c_chk"]')?.click();
      await vi.waitFor(() => {
        expect(writes).toContainEqual({ rowId: 'r0', columnId: 'c_chk', value: true });
      });

      // 点击隐藏列进入编辑态后，先按一次 Esc 只取消编辑，面板保持打开。
      panel.querySelector<HTMLElement>('[data-detail-value-trigger="c2"]')?.click();
      await nextTick();
      const editorInput = panel.querySelector<HTMLInputElement | HTMLTextAreaElement>(
        '.base-grid__editor-input, .base-grid__editor-textarea'
      );
      expect(editorInput).not.toBeNull();
      editorInput?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await nextTick();
      expect(openRowId.value).toBe('r0');

      // 焦点在详情面板内时，按 J / K 切换下一条 / 上一条，并同步表格高亮行。
      panel.focus();
      panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', bubbles: true }));
      await vi.waitFor(() => {
        expect(openRowId.value).toBe('r1');
        expect(host.querySelector('[data-detail-title="true"]')?.textContent?.trim()).toBe('下游任务');
        expect(
          host.querySelector('.base-grid__row[data-row-index="1"]')?.getAttribute('data-detail-open')
        ).toBe('true');
      });
      panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', bubbles: true }));
      await vi.waitFor(() => {
        expect(openRowId.value).toBe('r0');
      });

      // 焦点回到表格单元格时，按 Alt+ArrowDown / Alt+ArrowUp 可直接切换详情记录；按 J 不抢占单元格键入。
      const gridCell0 = host.querySelector<HTMLElement>('[data-row-id="r0"][data-column-id="c0"]')!;
      gridCell0.focus();
      gridCell0.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true, bubbles: true })
      );
      await vi.waitFor(() => {
        expect(openRowId.value).toBe('r1');
      });
      gridCell0.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowUp', altKey: true, bubbles: true })
      );
      await vi.waitFor(() => {
        expect(openRowId.value).toBe('r0');
      });
      gridCell0.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', bubbles: true }));
      await nextTick();
      expect(openRowId.value).toBe('r0');
      const gridEditorInput = host.querySelector<HTMLInputElement | HTMLTextAreaElement>(
        '.base-grid .base-grid__editor-input, .base-grid .base-grid__editor-textarea'
      );
      gridEditorInput?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await nextTick();

      // 点击“下一条”切换到 r1，再点“上一条”回到 r0。
      panel.querySelector<HTMLButtonElement>('[data-detail-nav="next"]')?.click();
      await vi.waitFor(() => {
        expect(openRowId.value).toBe('r1');
        expect(host.querySelector('[data-detail-title="true"]')?.textContent?.trim()).toBe('下游任务');
      });
      panel.querySelector<HTMLButtonElement>('[data-detail-nav="prev"]')?.click();
      await vi.waitFor(() => {
        expect(openRowId.value).toBe('r0');
      });

      // 非编辑态按 Esc 关闭面板，表格取消高亮并把焦点归还到原网格单元格。
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await nextTick();
      await nextTick();
      expect(openRowId.value).toBeNull();
      expect(host.querySelector('[data-record-detail-panel="true"]')).toBeNull();
      expect(host.querySelector('[data-detail-open="true"]')).toBeNull();
      const focused = document.activeElement as HTMLElement | null;
      expect(focused?.getAttribute('role')).toBe('gridcell');
      expect(focused?.dataset.rowId).toBe('r0');
    } finally {
      app.unmount();
      host.remove();
      vi.restoreAllMocks();
    }
  });

  it('displays backlink fieldLabel instead of UUID and opens cross-table source documents with rowId', async () => {
    const openedTargets: Array<{
      readonly projectId: string;
      readonly containerId: string;
      readonly rowId: string;
      readonly tableName: string;
      readonly rowTitle: string;
    }> = [];
    const emittedExternal: Array<typeof openedTargets[number]> = [];

    const source: BaseRowWindowSource = {
      async readWindow() {
        return {
          start: 0,
          rows: [{ rowId: 'r_target', version: 1, cells: { c0: '主角档案' } }],
          nextCursor: null,
        };
      },
      async count() {
        return 1;
      },
      async locate(_q, rowId) {
        return rowId === 'r_target' ? 0 : null;
      },
      async readBacklinks() {
        const scenes = Array.from({ length: 7 }, (_, index) => {
          const row = index + 1;
          return {
            id: 'r_cross_' + row,
            fieldId: '8f13c2a4-5b91-4d00-9f12-001122334455',
            fieldLabel: '关联人物',
            source: {
              projectId: 'proj_1',
              containerId: 'doc_scenes',
              rowId: 'r_cross_' + row,
              tableName: '分镜表',
              rowTitle: row === 1 ? '第 1 场 开场独白' : '分镜 ' + row,
              ...(row === 7 && {
                staleSince: 1720000000000,
                side: { text: '待审核', color: 'blue' as const },
              }),
            },
          };
        });
        return [...scenes, { ...scenes[0], fieldId: 'other', fieldLabel: '依据' }];
      },
      subscribe() {
        return () => {};
      },
      async writeCell(req) {
        return {
          ok: true,
          result: { rowId: req.rowId, columnId: req.columnId, version: req.expectedVersion + 1 },
        };
      },
    };

    const columns: readonly BaseGridColumn[] = [{ id: 'c0', label: '姓名', type: 'text', width: 160 }];
    const table: BaseGridTableSource = {
      source,
      containerId: 'doc_chars',
      columnIds: ['c0'],
      sorts: [],
    };

    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(BaseRecordDetailPanel, {
          titleColumnId: 'c0',
          table,
          tableRows: readRowsByQuery(table.source),
          rowId: 'r_target',
          columns,
          openExternalDocument: target => {
            openedTargets.push(target);
          },
          onOpenExternalRecord: target => {
            emittedExternal.push(target);
          },
        }),
    });

    try {
      app.mount(host);
      await nextTick();

      const item = await vi.waitFor(() => {
        const el = host.querySelector<HTMLElement>(
          '[data-detail-backlink-row="r_cross_1"][data-detail-backlink-table="doc_scenes"]'
        );
        expect(el).not.toBeNull();
        return el!;
      });

      expect(item.textContent).toContain('第 1 场 开场独白');
      const groups = host.querySelectorAll<HTMLElement>('[data-detail-backlink-group]');
      expect(groups).toHaveLength(2);
      expect(groups[0].querySelector('h4')?.textContent).toContain('分镜表 · 关联人物');
      expect(groups[1].querySelector('h4')?.textContent).toContain('分镜表 · 依据');
      const rows = () => groups[0].querySelectorAll<HTMLElement>('[data-detail-backlink-row]');
      expect(rows()).toHaveLength(5);
      expect(rows()[0].dataset.detailBacklinkRow).toBe('r_cross_7');
      expect(rows()[0].textContent).toMatch(/此后未修改.*待审核/s);
      const more = groups[0].querySelector<HTMLButtonElement>('button[aria-expanded]')!;
      expect(more.textContent).toContain('查看全部 7 条');
      more.click();
      await nextTick();
      expect(rows()).toHaveLength(7);
      expect(groups[1].querySelectorAll('[data-detail-backlink-row]')).toHaveLength(1);
      more.click();
      await nextTick();
      expect(rows()).toHaveLength(5);
      expect(item.textContent).not.toContain('8f13c2a4-5b91-4d00-9f12-001122334455');
      expect(item.getAttribute('aria-disabled')).not.toBe('true');

      item.click();
      await nextTick();

      expect(openedTargets).toEqual([
        {
          projectId: 'proj_1',
          containerId: 'doc_scenes',
          rowId: 'r_cross_1',
          tableName: '分镜表',
          rowTitle: '第 1 场 开场独白',
        },
      ]);
      expect(emittedExternal).toEqual(openedTargets);
    } finally {
      app.unmount();
      host.remove();
    }
  });

  it('支持顶栏按钮与 Cmd/Ctrl+Enter 展开为整页、两栏排布且长文本与图片通栏，并可收起回侧栏', async () => {
    const fixture = createSharedFixture([
      {
        rowId: 'r0',
        version: 1,
        cells: { c0: '项目里程碑', c1: 1280, c2: '进行中', c3: '多行说明内容', c4: null },
      },
      {
        rowId: 'r1',
        version: 1,
        cells: { c0: '二期规划', c1: 2560, c2: '待办', c3: '', c4: null },
      },
    ]);
    const columns: readonly BaseGridColumn[] = [
      { id: 'c0', label: '标题', type: 'text', width: 180 },
      { id: 'c1', label: '金额', type: 'number', width: 120 },
      { id: 'c2', label: '状态', type: 'text', width: 120 },
      { id: 'c3', label: '详细说明', type: 'text', width: 220, settings: { multiline: true } },
      { id: 'c4', label: '封面图', type: 'image', width: 140 },
    ];
    const table: BaseGridTableSource = {
      source: fixture.source,
      containerId: 'doc_detail_expand',
      columnIds: columns.map(c => c.id),
      sorts: [],
    };
    const expandedEvents: boolean[] = [];

    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(BaseRecordDetailPanel, {
          titleColumnId: 'c0',
          table,
          tableRows: readRowsByQuery(table.source),
          rowId: 'r0',
          columns,
          'onUpdate:expanded': (val: boolean) => expandedEvents.push(val),
        }),
    });

    try {
      app.mount(host);
      await nextTick();

      const panel = await vi.waitFor(() => {
        const el = host.querySelector<HTMLElement>('[data-record-detail-panel="true"]');
        expect(el).not.toBeNull();
        expect(host.querySelector('[data-detail-field-id="c3"]')).not.toBeNull();
        return el!;
      });

      // 默认侧栏形态
      expect(panel.dataset.recordDetailExpanded).toBe('false');
      expect(panel.classList.contains('base-record-detail--expanded')).toBe(false);

      // 多行长文本标记通栏（wide），普通短字段不标记；没放图的图片列只有一行“未填写”，也不通栏
      expect(host.querySelector('[data-detail-field-id="c1"]')?.getAttribute('data-detail-field-wide')).toBeNull();
      expect(host.querySelector('[data-detail-field-id="c3"]')?.getAttribute('data-detail-field-wide')).toBe('true');
      expect(host.querySelector('[data-detail-field-id="c4"]')?.getAttribute('data-detail-field-wide')).toBeNull();

      // 1. 点击顶栏展开按钮 -> 整页形态，仍保留在文档视图容器内（不 teleport 到 body，不遮挡侧栏与对话区）
      const toggleBtn = host.querySelector<HTMLButtonElement>('[data-detail-toggle-expand="true"]');
      expect(toggleBtn).not.toBeNull();
      toggleBtn!.click();
      await nextTick();
      expect(panel.dataset.recordDetailExpanded).toBe('true');
      expect(panel.classList.contains('base-record-detail--expanded')).toBe(true);
      expect(panel.parentElement).toBe(host);
      expect(panel.parentElement).not.toBe(document.body);
      expect(panel.getAttribute('aria-modal')).toBeNull();
      expect(toggleBtn!.getAttribute('aria-label')).toBe('还原');
      expect(expandedEvents).toEqual([true]);

      // 2. Cmd/Ctrl+Enter 返回侧栏，再按一次回到整页
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true }));
      await nextTick();
      expect(panel.dataset.recordDetailExpanded).toBe('false');
      expect(host.contains(panel)).toBe(true);
      expect(expandedEvents).toEqual([true, false]);

      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
      await nextTick();
      expect(panel.dataset.recordDetailExpanded).toBe('true');
      expect(panel.parentElement).toBe(host);
      expect(expandedEvents).toEqual([true, false, true]);

      // 3. 点击收起按钮返回侧栏
      toggleBtn!.click();
      await nextTick();
      expect(panel.dataset.recordDetailExpanded).toBe('false');
      expect(host.contains(panel)).toBe(true);
    } finally {
      app.unmount();
      host.remove();
    }
  });

  it('多选字段在记录详情中完整折行展示全部标签，不截断为 +N', async () => {
    const fixture = createSharedFixture([
      {
        rowId: 'r0',
        version: 1,
        cells: {
          c0: '多标签记录',
          c_tags: ['t1', 't2', 't3', 't4'],
        },
      },
    ]);
    const columns: readonly BaseGridColumn[] = [
      { id: 'c0', label: '标题', type: 'text', width: 180 },
      {
        id: 'c_tags',
        label: '标签',
        type: 'multi_select',
        width: 160,
        options: [
          { id: 't1', name: '深度', color: 'blue' },
          { id: 't2', name: '专题', color: 'green' },
          { id: 't3', name: '评测', color: 'orange' },
          { id: 't4', name: '实战', color: 'purple' },
        ],
      },
    ];
    const table: BaseGridTableSource = {
      source: fixture.source,
      containerId: 'doc_detail_wrap_chips',
      columnIds: columns.map(c => c.id),
      sorts: [],
    };
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp({
      render: () =>
        h(BaseRecordDetailPanel, {
          titleColumnId: 'c0',
          table,
          tableRows: readRowsByQuery(table.source),
          rowId: 'r0',
          columns,
        }),
    });

    try {
      app.mount(host);
      await nextTick();
      const tagsField = await vi.waitFor(() => {
        const el = host.querySelector<HTMLElement>('[data-detail-field-id="c_tags"]');
        expect(el).not.toBeNull();
        return el!;
      });
      const chipsWrap = tagsField.querySelector<HTMLElement>('.base-grid__cell-chips--wrap');
      expect(chipsWrap).not.toBeNull();
      expect(tagsField.querySelector('.base-grid__cell-overflow')).toBeNull();
      expect(tagsField.textContent).toContain('深度');
      expect(tagsField.textContent).toContain('专题');
      expect(tagsField.textContent).toContain('评测');
      expect(tagsField.textContent).toContain('实战');
    } finally {
      app.unmount();
      host.remove();
    }
  });

  it('快读首帧直接显示内容与位置，不闪过读取态或“不在当前结果中”；重复打开同一行不重挂载也不重读', async () => {
    const fixture = createSharedFixture([
      { rowId: 'r0', version: 1, cells: { c0: '第一条记录', c1: '隐藏内容' } },
      { rowId: 'r1', version: 1, cells: { c0: '第二条记录', c1: '另一隐藏' } },
    ]);
    const locateSpy = vi.spyOn(fixture.source, 'locate');
    const readSpy = vi.spyOn(fixture.source, 'readWindow');
    const visibleColumns: readonly BaseGridColumn[] = [
      { id: 'c0', label: '标题', type: 'text', width: 180 },
    ];
    const hiddenColumns: readonly BaseGridColumn[] = [
      { id: 'c1', label: '备注', type: 'text', width: 160 },
    ];
    const table: BaseGridTableSource = {
      source: fixture.source,
      containerId: 'tbl_preload_fast',
      columnIds: ['c0'],
      hiddenColumns,
      sorts: [],
    };

    const observedTitles: string[] = [];
    const observedPositions: string[] = [];
    const host = document.createElement('div');
    document.body.appendChild(host);
    const observer = new MutationObserver(() => {
      const title = host.querySelector('[data-detail-title="true"]')?.textContent?.trim();
      const pos = host.querySelector('[data-detail-position="true"]')?.textContent?.trim();
      if (title) observedTitles.push(title);
      if (pos) observedPositions.push(pos);
    });
    observer.observe(host, { childList: true, subtree: true, characterData: true });

    let openFromView!: (id: string) => void;
    let closeDetail!: () => void;
    const Host = defineComponent({
      setup() {
        const ctrl = useRecordDetailOpen({
          resolveTable: () => table,
          tableRows: () => readRowsByQuery(table.source),
          columns: () => visibleColumns,
          hiddenColumns: () => hiddenColumns,
        });
        openFromView = ctrl.openFromView;
        closeDetail = ctrl.close;
        return () =>
          ctrl.detailRow.value
            ? h(BaseRecordDetailPanel, {
   titleColumnId: 'c0',
                table,
                tableRows: readRowsByQuery(table.source),
                rowId: ctrl.detailRow.value,
                preloaded: ctrl.preloaded.value,
                columns: visibleColumns,
                hiddenColumns,
                viewName: '表格',
                onSelectRow: ctrl.selectFromPanel,
                onClose: ctrl.close,
              })
            : null;
      },
    });
    const app = createApp(Host);
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_key, fallback) => fallback,
    });

    try {
      app.mount(host);
      openFromView('r1');
      await vi.waitFor(() => {
        expect(host.querySelector('[data-record-detail-panel="true"]')).not.toBeNull();
      });

      const firstPanelEl = host.querySelector('[data-record-detail-panel="true"]')!;
      expect(host.querySelector('[data-detail-title="true"]')?.textContent?.trim()).toBe('第二条记录');
      expect(host.querySelector('[data-detail-position="true"]')?.textContent?.trim()).toBe(
        '表格 · 第 2 / 2 条'
      );
      expect(host.querySelector('[data-detail-hidden-toggle="true"]')?.textContent).toContain(
        '1 个隐藏字段'
      );
      expect(observedTitles.some(t => t.includes('正在读取记录'))).toBe(false);
      expect(observedPositions.some(p => p.includes('不在当前结果中'))).toBe(false);
      expect(locateSpy).toHaveBeenCalledTimes(1);
      expect(readSpy).toHaveBeenCalledTimes(1);

      // 重复打开同一行（含连续双击语义）：同一 DOM 节点不重挂载，不重读，不闪过读取态。
      openFromView('r1');
      openFromView('r1');
      await nextTick();
      await Promise.resolve();
      expect(host.querySelector('[data-record-detail-panel="true"]')).toBe(firstPanelEl);
      expect(locateSpy).toHaveBeenCalledTimes(1);
      expect(readSpy).toHaveBeenCalledTimes(1);

      // 关闭后再打开同样不闪。
      closeDetail();
      await nextTick();
      expect(host.querySelector('[data-record-detail-panel="true"]')).toBeNull();
      openFromView('r0');
      await vi.waitFor(() => {
        expect(host.querySelector('[data-detail-title="true"]')?.textContent?.trim()).toBe('第一条记录');
      });
      expect(observedTitles.some(t => t.includes('正在读取记录'))).toBe(false);
      expect(observedPositions.some(p => p.includes('不在当前结果中'))).toBe(false);
    } finally {
      observer.disconnect();
      app.unmount();
      host.remove();
    }
  });

  it('慢读超过阈值先挂载读取态且位置行不误报“不在当前结果中”；读取失败照常显示错误；真正被筛选排除后才显示不在当前结果中', async () => {
    vi.useFakeTimers();
    let resolveLocate!: (idx: number | null) => void;
    let locateCount = 0;
    const targetRow: BaseWindowRow = { rowId: 'r_slow', version: 1, cells: { c0: '慢读到达的记录' } };
    const filteredRow: BaseWindowRow = { rowId: 'r_filtered', version: 1, cells: { c0: '筛选外记录' } };
    let mode: 'slow' | 'error' | 'filtered' = 'slow';

    const source: BaseRowWindowSource = {
      async locate(q, rowId) {
        locateCount += 1;
        if (mode === 'error') throw new Error('network down');
        if (mode === 'filtered') {
          if (q.filter) return new Promise<number | null>(res => { resolveLocate = res; });
          return rowId === filteredRow.rowId ? 0 : null;
        }
        return new Promise<number | null>(res => {
          resolveLocate = res;
        });
      },
      async count() {
        return 4;
      },
      async readWindow() {
        return {
          start: 0,
          rows: [mode === 'filtered' ? filteredRow : targetRow],
          nextCursor: null,
        };
      },
      subscribe() {
        return () => {};
      },
      async writeCell() {
        return { ok: false, code: 'not_found', message: 'stub' };
      },
    };
    const columns: readonly BaseGridColumn[] = [{ id: 'c0', label: '标题', type: 'text', width: 180 }];
    const table: BaseGridTableSource = {
      source,
      containerId: 'tbl_slow',
      columnIds: ['c0'],
      filter: { kind: 'all', terms: [] },
      sorts: [],
    };

    const host = document.createElement('div');
    document.body.appendChild(host);
    let openFromView!: (id: string) => void;
    let closeDetail!: () => void;
    const Host = defineComponent({
      setup() {
        const ctrl = useRecordDetailOpen({
          resolveTable: () => table,
          tableRows: () => readRowsByQuery(table.source),
          columns: () => columns,
          hiddenColumns: () => [],
        });
        openFromView = ctrl.openFromView;
        closeDetail = ctrl.close;
        return () =>
          ctrl.detailRow.value
            ? h(BaseRecordDetailPanel, {
   titleColumnId: 'c0',
                table,
                tableRows: readRowsByQuery(table.source),
                rowId: ctrl.detailRow.value,
                preloaded: ctrl.preloaded.value,
                columns,
                viewName: '表格',
                onSelectRow: ctrl.selectFromPanel,
                onClose: ctrl.close,
              })
            : null;
      },
    });
    const app = createApp(Host);
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_key, fallback) => fallback,
    });

    try {
      app.mount(host);
      // 1. 慢读超过阈值 -> 先开面板显示读取中，位置行不得显示“不在当前结果中”。
      openFromView('r_slow');
      await nextTick();
      expect(host.querySelector('[data-record-detail-panel="true"]')).toBeNull();

      vi.advanceTimersByTime(DETAIL_PRELOAD_FALLBACK_MS);
      await nextTick();
      expect(host.querySelector('[data-record-detail-panel="true"]')).not.toBeNull();
      expect(host.querySelector('[data-detail-title="true"]')?.textContent?.trim()).toBe('正在读取记录…');
      expect(host.querySelector('[data-detail-position="true"]')).toBeNull();
      expect(locateCount).toBe(1);

      resolveLocate(1);
      for (let i = 0; i < 12; i += 1) await Promise.resolve();
      await nextTick();
      expect(host.querySelector('[data-detail-title="true"]')?.textContent?.trim()).toBe(
        '慢读到达的记录'
      );
      expect(host.querySelector('[data-detail-position="true"]')?.textContent?.trim()).toBe(
        '表格 · 第 2 / 4 条'
      );
      expect(locateCount).toBe(1);

      // 2. 读取失败 -> 照常打开面板并显示错误提示，不误报“不在当前结果中”，标题不停在“正在读取记录…”。
      closeDetail();
      await nextTick();
      mode = 'error';
      openFromView('r_err');
      for (let i = 0; i < 12; i += 1) await Promise.resolve();
      await nextTick();
      expect(host.querySelector('[data-record-detail-panel="true"]')).not.toBeNull();
      expect(host.querySelector('[role="alert"]')?.textContent).toContain('network down');
      expect(host.querySelector('[data-detail-title="true"]')?.textContent?.trim()).not.toContain(
        '正在读取记录'
      );
      expect(host.querySelector('[data-detail-position="true"]')).toBeNull();

      // 3. 记录确实被筛选排除：读完前不显示“不在当前结果中”，读完确认后才显示。
      closeDetail();
      await nextTick();
      mode = 'filtered';
      openFromView('r_filtered');
      vi.advanceTimersByTime(DETAIL_PRELOAD_FALLBACK_MS);
      await nextTick();
      expect(host.querySelector('[data-detail-position="true"]')).toBeNull();
      resolveLocate(null);
      for (let i = 0; i < 16; i += 1) await Promise.resolve();
      await nextTick();
      expect(host.querySelector('[data-detail-title="true"]')?.textContent?.trim()).toBe('筛选外记录');
      expect(host.querySelector('[data-detail-position="true"]')?.textContent?.trim()).toBe(
        '表格 · 不在当前结果中'
      );
    } finally {
      vi.useRealTimers();
      app.unmount();
      host.remove();
    }
  });

  it('分组视图中同一行出现在两个多选组时，面板切下一条与从网格点另一处均原地更新位置且不经过读取态', async () => {
    const groupRows: Readonly<Record<string, readonly BaseWindowRow[]>> = {
      tech: [
        { rowId: 'r1', version: 1, cells: { c0: '科技 1' } },
        { rowId: 'r_dup', version: 1, cells: { c0: '跨组记录' } },
      ],
      fin: [
        { rowId: 'r_dup', version: 1, cells: { c0: '跨组记录' } },
        { rowId: 'r2', version: 1, cells: { c0: '财经 2' } },
      ],
    };
    const sections: readonly GridGroupSection[] = [
      {
        groupIndex: 0,
        key: 'tech',
        keyId: 's:tech',
        count: 2,
        collapsed: false,
        headerFlatIndex: 0,
        firstDataFlatIndex: 1,
        endFlatIndex: 2,
        visibleDataCount: 2,
        dataStartIndex: 0,
      },
      {
        groupIndex: 1,
        key: 'fin',
        keyId: 's:fin',
        count: 2,
        collapsed: false,
        headerFlatIndex: 3,
        firstDataFlatIndex: 4,
        endFlatIndex: 5,
        visibleDataCount: 2,
        dataStartIndex: 2,
      },
    ];
    const baseSource: BaseRowWindowSource = {
      async locate(q, rowId) {
        const key = typeof q.group?.key === 'string' ? q.group.key : '';
        const idx = (groupRows[key] ?? []).findIndex(r => r.rowId === rowId);
        return idx >= 0 ? idx : null;
      },
      async count(q) {
        const key = typeof q.group?.key === 'string' ? q.group.key : '';
        return (groupRows[key] ?? []).length;
      },
      async readWindow(req) {
        const key = typeof req.group?.key === 'string' ? req.group.key : '';
        const start = req.window.kind === 'range' ? req.window.start : 0;
        const list = groupRows[key] ?? [];
        return { start, rows: list.slice(start, start + req.window.limit), nextCursor: null };
      },
      subscribe() {
        return () => {};
      },
      async writeCell() {
        return { ok: false, code: 'not_found', message: 'stub' };
      },
    };
    const columns: readonly BaseGridColumn[] = [{ id: 'c0', label: '标题', type: 'text', width: 180 }];
    const activeCell = ref<{ rowId: string | null; rowIndex: number } | null>({
      rowId: 'r_dup',
      rowIndex: 2,
    });
    const groupedSource = groupedDetail(baseSource, { columnId: 'c_tags' }, sections, () => activeCell.value);
    const table: BaseGridTableSource = {
      source: groupedSource,
      containerId: 'tbl_group_nav',
      columnIds: ['c0'],
      filter: { kind: 'all', terms: [] },
      sorts: [],
    };

    const observedTitles: string[] = [];
    const host = document.createElement('div');
    document.body.appendChild(host);
    const observer = new MutationObserver(() => {
      const title = host.querySelector('[data-detail-title="true"]')?.textContent?.trim();
      if (title) observedTitles.push(title);
    });
    observer.observe(host, { childList: true, subtree: true, characterData: true });

    let openFromView!: (id: string) => void;
    const Host = defineComponent({
      setup() {
        const ctrl = useRecordDetailOpen({
          resolveTable: () => table,
          tableRows: () => readRowsByQuery(table.source),
          columns: () => columns,
          hiddenColumns: () => [],
          resolveTargetOccurrenceKey: rowId =>
            resolveGroupKeyIdForCell(sections, activeCell.value, rowId),
          resolveCurrentOccurrenceKey: rowId => groupedSource.getCurrentGroupKeyId(rowId),
          prepareOpenFromView: () => groupedSource.preferActiveGroup(),
        });
        openFromView = ctrl.openFromView;
        const tableComputed = computed(() => table);
        return () =>
          ctrl.detailRow.value
            ? h(BaseRecordDetailPanel, {
   titleColumnId: 'c0',
                table: tableComputed.value,
                tableRows: readRowsByQuery(tableComputed.value.source),
                rowId: ctrl.detailRow.value,
                preloaded: ctrl.preloaded.value,
                columns,
                viewName: '表格',
                onSelectRow: ctrl.selectFromPanel,
                onClose: ctrl.close,
              })
            : null;
      },
    });
    const app = createApp(Host);
    app.provide(SHARED_COMPONENT_LOCALIZATION_PORT_KEY, {
      message: (_key, fallback) => fallback,
    });

    try {
      app.mount(host);
      // 1. 从第一个分组（科技）点开 r_dup -> 首帧即第 2 / 4 条。
      openFromView('r_dup');
      await vi.waitFor(() => {
        expect(host.querySelector('[data-detail-position="true"]')?.textContent?.trim()).toBe(
          '表格 · 第 2 / 4 条'
        );
      });
      const panelEl = host.querySelector('[data-record-detail-panel="true"]')!;

      // 2. 在面板内点“下一条”进入第二个分组（财经）的 r_dup -> 不重挂载，直接变成第 3 / 4 条。
      host.querySelector<HTMLButtonElement>('[data-detail-nav="next"]')!.click();
      await vi.waitFor(() => {
        expect(host.querySelector('[data-detail-position="true"]')?.textContent?.trim()).toBe(
          '表格 · 第 3 / 4 条'
        );
      });
      expect(host.querySelector('[data-record-detail-panel="true"]')).toBe(panelEl);

      // 3. 在网格里重新点第一个分组（科技）里的 r_dup -> 不重挂载，原地回到第 2 / 4 条。
      activeCell.value = { rowId: 'r_dup', rowIndex: 2 };
      openFromView('r_dup');
      await vi.waitFor(() => {
        expect(host.querySelector('[data-detail-position="true"]')?.textContent?.trim()).toBe(
          '表格 · 第 2 / 4 条'
        );
      });
      expect(host.querySelector('[data-record-detail-panel="true"]')).toBe(panelEl);

      // 4. 在网格里点第二个分组（财经）里的 r_dup -> 不重挂载，原地切到第 3 / 4 条。
      activeCell.value = { rowId: 'r_dup', rowIndex: 4 };
      openFromView('r_dup');
      await vi.waitFor(() => {
        expect(host.querySelector('[data-detail-position="true"]')?.textContent?.trim()).toBe(
          '表格 · 第 3 / 4 条'
        );
      });
      expect(host.querySelector('[data-record-detail-panel="true"]')).toBe(panelEl);
      expect(observedTitles.some(t => t.includes('正在读取记录'))).toBe(false);
    } finally {
      observer.disconnect();
      app.unmount();
      host.remove();
    }
  });
});

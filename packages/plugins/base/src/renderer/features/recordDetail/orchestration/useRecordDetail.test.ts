import type { JsonValue } from '@app/schemas';
import type { BaseRowChange, BaseRowWindowSource, BaseWindowRow } from '@plugin/base/shared';
import { computed, effectScope, ref } from 'vue';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_GRID_CELL_EDITOR_REGISTRY,
  defaultGridMessageTranslate,
  type BaseGridColumn,
  type BaseGridTableSource,
} from '../../grid';
import { useRecordDetail } from './useRecordDetail';

function createDetailTestSource(initialRows: readonly BaseWindowRow[]) {
  const rows = initialRows.map(r => ({ ...r, cells: { ...r.cells } }));
  const listeners = new Set<(change: BaseRowChange) => void>();
  const readWindowCalls: { readonly columnIds: readonly string[]; readonly start: number }[] = [];

  const source: BaseRowWindowSource = {
    async readWindow(req) {
      const start = req.window.kind === 'range' ? req.window.start : 0;
      readWindowCalls.push({ columnIds: [...req.columnIds], start });
      const ordered = req.sorts[0]?.direction === 'desc' ? [...rows].reverse() : rows;
      return {
        start,
        rows: ordered.slice(start, start + req.window.limit).map(r => {
          const projected: Record<string, JsonValue> = {};
          for (const id of req.columnIds) {
            projected[id] = r.cells[id] ?? null;
          }
          return { ...r, cells: projected };
        }),
        nextCursor: null,
      };
    },
    async count() {
      return rows.length;
    },
    async locate(q, rowId) {
      const ordered = q.sorts[0]?.direction === 'desc' ? [...rows].reverse() : rows;
      const idx = ordered.findIndex(r => r.rowId === rowId);
      return idx >= 0 ? idx : null;
    },
    async readBacklinks(_cid, rowId) {
      if (rowId === 'r0') {
        return [
          { id: 'r2', fieldId: 'c_rel' },
          { id: 'ext_doc_row_9', fieldId: 'ext_field' },
        ];
      }
      return [];
    },
    subscribe(_cid, listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async writeCell(req) {
      const hit = rows.find(r => r.rowId === req.rowId);
      if (!hit) return { ok: false, code: 'not_found', message: 'not found' };
      if (hit.version !== req.expectedVersion) {
        return { ok: false, code: 'version_conflict', message: `行版本已变为 ${hit.version}。` };
      }
      hit.version += 1;
      hit.cells = { ...hit.cells, [req.columnId]: req.value };
      for (const fn of listeners) fn({ containerId: req.containerId, rowId: hit.rowId, version: hit.version });
      return {
        ok: true,
        result: { rowId: hit.rowId, columnId: req.columnId, version: hit.version },
      };
    },
  };

  return {
    source,
    rows,
    readWindowCalls,
    mutateExternally(rowId: string, columnId: string, value: JsonValue) {
      const hit = rows.find(r => r.rowId === rowId);
      if (!hit) return;
      hit.version += 1;
      hit.cells = { ...hit.cells, [columnId]: value };
      for (const fn of listeners) fn({ containerId: 'tbl_1', rowId: hit.rowId, version: hit.version });
    },
  };
}

describe('useRecordDetail', () => {
  const visibleColumns: readonly BaseGridColumn[] = [
    { id: 'c_title', label: '标题', type: 'text', width: 180 },
    { id: 'c_budget', label: '预算', type: 'number', width: 120 },
  ];
  const hiddenColumns: readonly BaseGridColumn[] = [
    { id: 'c_secret', label: '隐藏备注', type: 'text', width: 160 },
    { id: 'c_rel', label: '关联任务', type: 'relation', width: 180 },
  ];

  it('loads all columns including hidden ones, resolves backlinks, and navigates prev/next in current view sort order', async () => {
    const fixture = createDetailTestSource([
      {
        rowId: 'r0',
        version: 1,
        cells: { c_title: '首条记录', c_budget: 100, c_secret: '机密 A', c_rel: null },
        sources: { c_title: { kind: 'user' }, c_secret: { kind: 'run', runId: 'run_8' } },
      },
      {
        rowId: 'r1',
        version: 1,
        cells: { c_title: '第二条记录', c_budget: 200, c_secret: '机密 B', c_rel: null },
      },
      {
        rowId: 'r2',
        version: 1,
        cells: { c_title: '引用方任务', c_budget: 300, c_secret: '机密 C', c_rel: null },
      },
    ]);

    const rowIdRef = ref<string | null>('r0');
    const tableRef = ref<BaseGridTableSource>({
      source: fixture.source,
      containerId: 'tbl_1',
      columnIds: visibleColumns.map(c => c.id),
      sorts: [{ columnId: 'c_title', direction: 'desc' }],
    });

    const scope = effectScope();
    const detail = scope.run(() =>
      useRecordDetail({
        table: computed(() => tableRef.value),
        rowId: computed(() => rowIdRef.value),
        columns: computed(() => visibleColumns),
        hiddenColumns: computed(() => hiddenColumns),
        editorRegistry: computed(() => DEFAULT_GRID_CELL_EDITOR_REGISTRY),
        translate: computed(() => defaultGridMessageTranslate),
        onSelectRow: next => {
          rowIdRef.value = next;
        },
      })
    );
    if (!detail) throw new Error('expected detail');

    for (let i = 0; i < 8; i += 1) await Promise.resolve();

    // 确认请求了全部列（包含隐藏列 c_secret、c_rel）。
    expect(fixture.readWindowCalls[0]?.columnIds).toEqual(['c_title', 'c_budget', 'c_secret', 'c_rel']);
    expect(detail.record.value?.cells.c_secret).toBe('机密 A');
    expect(detail.record.value?.sources?.c_secret).toEqual({ kind: 'run', runId: 'run_8' });

    // 在降序视图里，r0 排在末尾（index=2, total=3）：只能上一条，不能下一条。
    expect(detail.nav.value).toEqual({ index: 2, total: 3, canPrev: true, canNext: false });

    // 反向引用：同表行 r2 解析出标题与字段名，未带来源目标的跨表行回退为原 ID 且不可跳转。
    expect(detail.backlinks.value).toEqual([
      {
        rowId: 'r2',
        fieldId: 'c_rel',
        fieldLabel: '关联任务',
        title: '引用方任务',
        inSameTable: true,
        navigable: true,
        staleSince: null,
      },
      {
        rowId: 'ext_doc_row_9',
        fieldId: 'ext_field',
        fieldLabel: 'ext_field',
        title: 'ext_doc_row_9',
        inSameTable: false,
        navigable: false,
        staleSince: null,
      },
    ]);

    // 点击“上一条”按降序视图顺序切到 r1（index=1）。
    expect(await detail.goPrev()).toBe(true);
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    expect(rowIdRef.value).toBe('r1');
    expect(detail.record.value?.cells.c_title).toBe('第二条记录');
    expect(detail.nav.value).toEqual({ index: 1, total: 3, canPrev: true, canNext: true });

    scope.stop();
  });

  it('defers remote refreshes while editing and surfaces version_conflict without losing draft', async () => {
    const fixture = createDetailTestSource([
      {
        rowId: 'r0',
        version: 1,
        cells: { c_title: '初始标题', c_budget: 100, c_secret: '初始隐藏' },
      },
    ]);

    const rowIdRef = ref<string | null>('r0');
    const tableRef = ref<BaseGridTableSource>({
      source: fixture.source,
      containerId: 'tbl_1',
      columnIds: visibleColumns.map(c => c.id),
      sorts: [],
    });

    const scope = effectScope();
    const detail = scope.run(() =>
      useRecordDetail({
        table: computed(() => tableRef.value),
        rowId: computed(() => rowIdRef.value),
        columns: computed(() => visibleColumns),
        hiddenColumns: computed(() => hiddenColumns),
        editorRegistry: computed(() => DEFAULT_GRID_CELL_EDITOR_REGISTRY),
        translate: computed(() => defaultGridMessageTranslate),
        onSelectRow: next => {
          rowIdRef.value = next;
        },
      })
    );
    if (!detail) throw new Error('expected detail');

    for (let i = 0; i < 8; i += 1) await Promise.resolve();

    // 开始编辑隐藏列 c_secret。
    detail.editController.startEdit({ rowIndex: 0, column: hiddenColumns[0] });
    detail.editController.setDraft('我的隐藏草稿');

    // 另一页更新了同一行，编辑期间不得打断草稿。
    fixture.mutateExternally('r0', 'c_secret', '远端已提交');
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    expect(detail.editController.session.value?.draft).toBe('我的隐藏草稿');

    // 提交触发 version_conflict 并保留后端原文与草稿。
    expect(await detail.editController.commitEdit()).toBe(false);
    expect(detail.editController.session.value?.draft).toBe('我的隐藏草稿');
    expect(detail.editController.session.value?.conflict?.message).toContain('行版本已变为');

    // 取消编辑后自动回放被推迟的刷新，看到远端最新值。
    detail.editController.cancelEdit();
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
    expect(detail.record.value?.cells.c_secret).toBe('远端已提交');
    scope.stop();
  });
});

// @vitest-environment jsdom
import type {
  BaseColumnMutation,
  BaseColumnOperations,
  BaseColumnPreview,
  BaseRowWindowSource,
  BaseViewLayoutTarget,
} from '@plugin/base/shared';
import { computed, effectScope, ref } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import type { GridColumnSettingCommand } from '../definitions/columnMenuTypes';
import { defaultGridMessageTranslate } from '../definitions/gridMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';
import { buildColumnMenuOptions } from '../functions/columnMenuOptions';
import type { TableUndoStep } from '../functions/tableUndoStack';
import { useGridColumnMenu } from './useGridColumnMenu';
import { clearTableUndoHistory, useTableUndoHistory } from './useTableUndoHistory';

function createColumnOpsHarness(overrides?: Partial<BaseColumnOperations>) {
  const applied: BaseColumnMutation[] = [];
  let revision = 3;
  let previewCalls = 0;

  const columnOperations: BaseColumnOperations = {
    readRoles: async () => ({ ok: true, result: {} }),
    setRoles: async () => {
      revision += 1;
      return { ok: true, result: { revision, roles: {} } };
    },
    listTags: async () => [{ id: 'tag_1', name: '任务' }],
    previewType: async req => {
      previewCalls += 1;
      const preview: BaseColumnPreview = {
        expectedLayoutRevision: revision,
        definitionRevision: previewCalls,
        impactKey: `impact_${previewCalls}`,
        type: req.type,
        affected: previewCalls === 1 ? 12 : 15,
        cleared: previewCalls === 1 ? 2 : 3,
        samples: [{ object: { kind: 'record', id: 'r0' }, from: '面议', to: null }],
      };
      return { ok: true, result: preview };
    },
    apply: async req => {
      applied.push(req);
      revision += 1;
      if (req.kind === 'undo') {
        return { ok: true, result: { columnId: 'c1', revision, changeId: null } };
      }
      return {
        ok: true,
        result: {
          columnId: req.kind === 'create' ? 'c_new' : req.columnId,
          revision,
          changeId: `chg_${applied.length}`,
        },
      };
    },
    ...overrides,
  };

  const source: BaseRowWindowSource = {
    layoutTarget: { viewId: 'v1', expectedLayoutRevision: revision },
    columnOperations,
    operations: {
      addRow: async () => ({ ok: true, result: { rowId: 'r_new', version: 1 } }),
      deleteRow: async req => ({ ok: true, result: { rowId: req.rowId, version: 2 } }),
      moveRow: async req => ({ ok: true, result: { rowId: req.rowId, version: 2 } }),
      writeCells: async () => ({ ok: true, result: [] }),
      saveViewColumns: async () => ({ ok: true, result: { viewId: 'v1', revision: ++revision } }),
    },
    readWindow: async () => ({ start: 0, rows: [], nextCursor: null }),
    count: async () => 0,
    locate: async () => null,
    subscribe: () => () => {},
    writeCell: async req => ({
      ok: true,
      result: { rowId: req.rowId, columnId: req.columnId, version: req.expectedVersion + 1 },
    }),
  };

  return {
    source,
    applied,
    getRevision: () => revision,
    setRevision: (next: number) => {
      revision = next;
    },
    getPreviewCalls: () => previewCalls,
  };
}

describe('useGridColumnMenu', () => {
  const columns: readonly BaseGridColumn[] = [
    { id: 'c0', label: '标题', type: 'text', width: 180, tagId: 'tag_1' },
    {
      id: 'c1',
      label: '状态',
      type: 'status',
      width: 140,
      tagId: 'tag_1',
      options: [
        { id: 'o1', name: '待办', category: 'todo', color: 'gray' },
        { id: 'o2', name: '完成', category: 'done', color: 'green' },
      ],
    },
    { id: 'c2', label: '报价', type: 'text', width: 140, tagId: 'tag_1' },
  ];
  const hiddenColumns: readonly BaseGridColumn[] = [
    { id: 'c3', label: '备注', type: 'text', width: 140, tagId: 'tag_1' },
  ];

  it('renames column (handling similar_name confirmation), edits options, and supports undo after remove', async () => {
    let firstRename = true;
    const harness = createColumnOpsHarness({
      apply: async req => {
        if (req.kind === 'rename' && firstRename && !req.allowSimilar) {
          firstRename = false;
          return { ok: false, code: 'similar_name', message: '存在相近列名“状态2”' };
        }
        harness.applied.push(req);
        const nextRev = harness.getRevision() + 1;
        harness.setRevision(nextRev);
        return {
          ok: true,
          result: {
            columnId: req.kind === 'undo' ? 'c1' : req.kind === 'create' ? 'c_new' : req.columnId,
            revision: nextRev,
            changeId: req.kind === 'undo' ? null : `chg_${harness.applied.length}`,
          },
        };
      },
    });

    let target: BaseViewLayoutTarget = { viewId: 'v1', expectedLayoutRevision: 3 };
    const refreshWindow = vi.fn();
    const restoreHiddenColumn = vi.fn(async () => true);

    const menu = useGridColumnMenu({
      source: ref(harness.source),
      containerId: ref('base_1'),
      resolvedColumns: computed(() => columns),
      hiddenColumns: computed(() => hiddenColumns),
      getLayoutTarget: () => target,
      updateLayoutRevision: revision => {
        target = { ...target, expectedLayoutRevision: revision };
      },
      hideColumn: async () => true,
      restoreHiddenColumn,
      refreshWindow,
    });

    // 改名遇到 similar_name 时提示用户二次确认，再带 allowSimilar: true 提交成功。
    menu.openEditDialog(columns[1]);
    menu.updateEditDraft({ draftName: '状态栏' });
    expect(await menu.submitEdit(false)).toBe(false);
    expect(menu.activeDialog.value?.kind).toBe('edit');
    expect(menu.activeDialog.value?.allowSimilarPrompt).toBe(true);

    expect(await menu.submitEdit(true)).toBe(true);
    expect(menu.activeDialog.value).toBeNull();
    expect(harness.applied[0]).toEqual({
      kind: 'rename',
      containerId: 'base_1',
      columnId: 'c1',
      tagId: 'tag_1',
      name: '状态栏',
      allowSimilar: true,
      expectedLayoutRevision: 3,
    });

    // 编辑选项保留稳定 ID 并提交规范化后的列表。
    menu.openEditDialog(columns[1]);
    menu.addOptionDraft();
    const addedKey = menu.activeDialog.value?.drafts[2]?.key ?? '';
    menu.updateOptionDraft(addedKey, { name: '进行中', category: 'doing', color: 'blue' });
    expect(await menu.submitEdit(false)).toBe(true);
    expect(harness.applied[1]).toEqual({
      kind: 'options',
      containerId: 'base_1',
      columnId: 'c1',
      tagId: 'tag_1',
      options: [
        { id: 'o1', name: '待办', category: 'todo', color: 'gray' },
        { id: 'o2', name: '完成', category: 'done', color: 'green' },
        { name: '进行中', category: 'doing', color: 'blue' },
      ],
      expectedLayoutRevision: 4,
    });

    // 直接删除列后记录 changeId，点击撤回能回放 undo。
    expect(await menu.removeColumnDirect(columns[1])).toBe(true);
    expect(menu.pendingUndo.value).toEqual({ changeId: 'chg_3', columnLabel: '状态' });

    expect(await menu.undoLastColumnChange()).toBe(true);
    expect(menu.pendingUndo.value).toBeNull();
    expect(harness.applied[3]).toEqual({
      kind: 'undo',
      containerId: 'base_1',
      changeId: 'chg_3',
      expectedLayoutRevision: 6,
    });
  });

  it('previews type change impact/cleared counts and automatically re-previews on preview_stale before confirming', async () => {
    let confirmCalls = 0;
    const harness = createColumnOpsHarness({
      apply: async req => {
        if (req.kind === 'confirm') {
          confirmCalls += 1;
          if (confirmCalls === 1) {
            // 模拟别的端改了布局使版本升到 4，重新预览后应沿用新预览返回的 expectedLayoutRevision。
            harness.setRevision(4);
            return { ok: false, code: 'preview_stale', message: '表格已更改，请重新预览。' };
          }
        }
        harness.applied.push(req);
        const nextRev = harness.getRevision() + 1;
        harness.setRevision(nextRev);
        return {
          ok: true,
          result: { columnId: 'c2', revision: nextRev, changeId: 'chg_type' },
        };
      },
    });

    let target: BaseViewLayoutTarget = { viewId: 'v1', expectedLayoutRevision: 3 };
    const menu = useGridColumnMenu({
      source: ref(harness.source),
      containerId: ref('base_1'),
      resolvedColumns: computed(() => columns),
      hiddenColumns: computed(() => []),
      getLayoutTarget: () => target,
      updateLayoutRevision: revision => {
        target = { ...target, expectedLayoutRevision: revision };
      },
      hideColumn: async () => true,
      restoreHiddenColumn: async () => true,
      refreshWindow: vi.fn(),
    });

    menu.openEditDialog(columns[2]);
    await menu.selectChangeTypeTarget('number');
    expect(harness.getPreviewCalls()).toBe(1);
    expect(menu.activeDialog.value?.kind).toBe('edit');
    expect(menu.activeDialog.value?.preview?.affected).toBe(12);
    expect(menu.activeDialog.value?.preview?.cleared).toBe(2);

    // 首次确认收到 preview_stale：提示过期并自动重拉第 2 次预览，展示最新受影响数与清空数。
    expect(await menu.submitEdit(false)).toBe(false);
    expect(harness.getPreviewCalls()).toBe(2);
    expect(menu.activeDialog.value?.kind).toBe('edit');
    expect(menu.activeDialog.value?.previewStale).toBe(true);
    expect(menu.activeDialog.value?.preview?.affected).toBe(15);
    expect(menu.activeDialog.value?.preview?.cleared).toBe(3);
    expect(menu.activeDialog.value?.preview?.impactKey).toBe('impact_2');

    // 用户复核最新预览后再次确认，原样交回最新预览并使用 preview.expectedLayoutRevision（4）。
    expect(await menu.submitEdit(false)).toBe(true);
    expect(menu.activeDialog.value).toBeNull();
    expect(harness.applied[0]).toEqual({
      kind: 'confirm',
      containerId: 'base_1',
      columnId: 'c2',
      tagId: 'tag_1',
      type: 'number',
      confirmation: {
        expectedLayoutRevision: 4,
        definitionRevision: 2,
        impactKey: 'impact_2',
        type: 'number',
        affected: 15,
        cleared: 3,
        samples: [{ object: { kind: 'record', id: 'r0' }, from: '面议', to: null }],
      },
      expectedLayoutRevision: 4,
    });
  });

  it('records a format undo snapshot that only carries the keys the column type accepts', async () => {
    const harness = createColumnOpsHarness();
    let target: BaseViewLayoutTarget = { viewId: 'v1', expectedLayoutRevision: 3 };
    const recorded: TableUndoStep[] = [];
    // 这一列从数字改成了货币，设置里还留着数字列的千分位和前缀；撤回时带回去会被后端拒绝。
    const price: BaseGridColumn = {
      id: 'c4',
      label: '报价',
      type: 'currency',
      width: 140,
      tagId: 'tag_1',
      settings: { currency: 'USD', decimalPlaces: 2, useGrouping: true, prefix: '$' },
    };
    const menu = useGridColumnMenu({
      source: ref(harness.source),
      containerId: ref('base_1'),
      resolvedColumns: computed(() => [...columns, price]),
      hiddenColumns: computed(() => []),
      getLayoutTarget: () => target,
      updateLayoutRevision: revision => {
        target = { ...target, expectedLayoutRevision: revision };
      },
      hideColumn: async () => true,
      restoreHiddenColumn: async () => true,
      refreshWindow: vi.fn(),
      onRecordColumnUndo: step => recorded.push(step),
    });

    menu.openEditDialog(price);
    expect(menu.activeDialog.value?.typeSettings).toEqual({ currency: 'USD', decimalPlaces: 2 });
    menu.updateEditDraft({ typeSettings: { currency: 'EUR', decimalPlaces: 2 } });
    expect(await menu.submitEdit(false)).toBe(true);

    expect(harness.applied).toEqual([
      {
        kind: 'format',
        containerId: 'base_1',
        columnId: 'c4',
        tagId: 'tag_1',
        expectedLayoutRevision: 3,
        settings: { currency: 'EUR', decimalPlaces: 2 },
      },
    ]);
    expect(recorded).toEqual([
      {
        kind: 'columnFormat',
        columnId: 'c4',
        columnLabel: '报价',
        tagId: 'tag_1',
        beforeFormat: { currency: 'USD', decimalPlaces: 2 },
        afterFormat: { currency: 'EUR', decimalPlaces: 2 },
      },
    ]);
  });

  describe('settings changed straight from the column menu', () => {
    /** 搭一张表：列头菜单 + 表级撤销历史，与网格里的接法相同（撤销步交给历史记录）。 */
    function setup(column: BaseGridColumn) {
      const harness = createColumnOpsHarness();
      let target: BaseViewLayoutTarget = { viewId: 'v1', expectedLayoutRevision: 3 };
      // 撤销历史从数据源的 layoutTarget 读当前布局版本，写成功后一并换成新版本。
      const source = ref<BaseRowWindowSource>(harness.source);
      const updateLayoutRevision = (revision: number) => {
        target = { ...target, expectedLayoutRevision: revision };
        source.value = { ...source.value, layoutTarget: target };
      };
      const scope = effectScope();
      const { menu, history } = scope.run(() => {
        const history = useTableUndoHistory({
          containerId: ref('base_menu'),
          source,
          updateLayoutRevision,
        });
        const menu = useGridColumnMenu({
          source,
          containerId: ref('base_menu'),
          resolvedColumns: computed(() => [columns[0], column]),
          hiddenColumns: computed(() => []),
          getLayoutTarget: () => target,
          updateLayoutRevision,
          hideColumn: async () => true,
          restoreHiddenColumn: async () => true,
          refreshWindow: vi.fn(),
          onRecordColumnUndo: step => history.recordStep(step),
        });
        return { menu, history };
      })!;
      const anchor = document.createElement('button');

      /** 打开这一列的菜单，按菜单项 id 取它的命令（与菜单组件拿到的是同一份）。 */
      function commandOf(id: string): GridColumnSettingCommand {
        expect(menu.openColumnMenu(column.id, anchor)).toBe(true);
        const command = buildColumnMenuOptions({
          column,
          columnActions: menu.openMenuActions.value,
          queryActions: menu.openMenuQueryActions.value,
          canCreateAiColumn: false,
          hasGenerationPort: false,
          generationHeaderState: null,
          pendingFileLinks: { count: 0, confirmLabel: '' },
          translate: defaultGridMessageTranslate,
        }).commands.get(`special:${id}`);
        if (command?.kind !== 'format' && command?.kind !== 'display' && command?.kind !== 'editColumn') {
          throw new Error(`菜单里没有设置项 ${id}`);
        }
        return command;
      }

      return {
        harness,
        menu,
        history,
        commandOf,
        dispose: () => {
          scope.stop();
          clearTableUndoHistory('base_menu');
        },
      };
    }

    it('switches number decimals, undoes back to the old format, and ignores clicks on the current choice', async () => {
      const amount: BaseGridColumn = {
        id: 'c5',
        label: '预算',
        type: 'number',
        width: 140,
        tagId: 'tag_1',
        settings: { decimalPlaces: 2, useGrouping: true, prefix: '¥' },
      };
      const t = setup(amount);
      try {
        // 当前就是 2 位小数：再点一次不写入，也不多出一步撤销。
        await t.menu.triggerSettingCommand(t.commandOf('decimals-2'));
        expect(t.harness.applied).toEqual([]);

        await t.menu.triggerSettingCommand(t.commandOf('decimals-0'));
        expect(t.menu.openMenu.value).toBeNull();
        expect(t.harness.applied).toEqual([
          {
            kind: 'format',
            containerId: 'base_menu',
            columnId: 'c5',
            tagId: 'tag_1',
            expectedLayoutRevision: 3,
            settings: { decimalPlaces: 0, useGrouping: true, prefix: '¥' },
          },
        ]);

        await t.history.undo();
        expect(t.harness.applied[1]).toEqual({
          kind: 'format',
          containerId: 'base_menu',
          columnId: 'c5',
          tagId: 'tag_1',
          expectedLayoutRevision: 4,
          settings: { decimalPlaces: 2, useGrouping: true, prefix: '¥' },
        });
      } finally {
        t.dispose();
      }
    });

    it('turns the thousands separator off and back through the toggle item', async () => {
      const amount: BaseGridColumn = {
        id: 'c5',
        label: '预算',
        type: 'number',
        width: 140,
        tagId: 'tag_1',
        settings: { useGrouping: true },
      };
      const t = setup(amount);
      try {
        await t.menu.triggerSettingCommand(t.commandOf('grouping'));
        expect(t.harness.applied.map(req => req.kind === 'format' && req.settings)).toEqual([
          { useGrouping: false },
        ]);
        await t.history.undo();
        expect(t.harness.applied.map(req => req.kind === 'format' && req.settings)).toEqual([
          { useGrouping: false },
          { useGrouping: true },
        ]);
      } finally {
        t.dispose();
      }
    });

    it('changes currency with a snapshot that drops keys left over from a number column', async () => {
      // 这一列从数字改成了货币，设置里还留着数字列的千分位和前缀；撤回时带回去会被后端拒绝。
      const price: BaseGridColumn = {
        id: 'c6',
        label: '报价',
        type: 'currency',
        width: 140,
        tagId: 'tag_1',
        settings: { currency: 'USD', decimalPlaces: 2, useGrouping: true, prefix: '$' },
      };
      const t = setup(price);
      try {
        await t.menu.triggerSettingCommand(t.commandOf('currency-EUR'));
        expect(t.harness.applied).toMatchObject([
          { kind: 'format', settings: { currency: 'EUR', decimalPlaces: 2 } },
        ]);
        await t.history.undo();
        expect(t.harness.applied[1]).toMatchObject({
          kind: 'format',
          settings: { currency: 'USD', decimalPlaces: 2 },
        });
        expect(t.harness.applied[1]).not.toHaveProperty('settings.prefix');
      } finally {
        t.dispose();
      }
    });

    it('switches a select column to tag display and undoes it', async () => {
      const priority: BaseGridColumn = {
        id: 'c7',
        label: '优先级',
        type: 'select',
        width: 140,
        tagId: 'tag_1',
        choiceDisplay: 'symbol_text',
        options: [{ id: 'p1', name: '高' }],
      };
      const t = setup(priority);
      try {
        await t.menu.triggerSettingCommand(t.commandOf('display-tag'));
        expect(t.harness.applied).toMatchObject([{ kind: 'display', choiceDisplay: 'tag' }]);
        await t.history.undo();
        expect(t.harness.applied[1]).toMatchObject({ kind: 'display', choiceDisplay: 'symbol_text' });
      } finally {
        t.dispose();
      }
    });

    it('opens the edit dialog at the format section from “More formats…”', async () => {
      const amount: BaseGridColumn = { id: 'c5', label: '预算', type: 'number', width: 140, tagId: 'tag_1' };
      const t = setup(amount);
      try {
        await t.menu.triggerSettingCommand(t.commandOf('moreFormats'));
        expect(t.menu.activeDialog.value).toMatchObject({ kind: 'edit', focusSection: 'format' });
        expect(t.harness.applied).toEqual([]);
      } finally {
        t.dispose();
      }
    });
  });
});

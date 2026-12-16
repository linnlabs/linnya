// @vitest-environment jsdom
import type { BaseColumnMutation, BaseViewLayoutTarget } from '@plugin/base/shared';
import { computed, effectScope, ref } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import type { BaseGridColumn } from '../definitions/gridTypes';
import { createColumnOpsHarness } from '../testing/columnMenuHarness';
import { clearTableUndoHistory, useTableUndoHistory } from './useTableUndoHistory';
import { useGridColumnMenu } from './useGridColumnMenu';

describe('column edit dialog partial commit', () => {
  const code = (): BaseGridColumn => ({
    id: 'c_code',
    label: '货号',
    type: 'text',
    width: 140,
    tagId: 'tag_1',
  });

  function setup() {
    let revision = 3;
    let uniqueAttempts = 0;
    const applied: BaseColumnMutation[] = [];
    let harness!: ReturnType<typeof createColumnOpsHarness>;
    harness = createColumnOpsHarness({
      apply: async req => {
        applied.push(req);
        revision += 1;
        harness.setRevision(revision);
        if (req.kind === 'unique' && uniqueAttempts++ === 0) {
          return {
            ok: false,
            code: 'duplicate_values',
            message: '此列已有 1 条重复记录，去重后才能开启。',
            duplicates: {
              fieldId: 'c_code',
              count: 1,
              samples: [{ value: 'A01', rowId: 'r1', conflictId: 'r2' }],
            },
          };
        }
        return {
          ok: true,
          result: {
            columnId: req.kind === 'create' ? 'c_new' : req.kind === 'undo' ? 'c_code' : req.columnId,
            revision,
            changeId: req.kind === 'undo' ? null : `chg_${applied.length}`,
          },
        };
      },
    });
    const source = ref(harness.source);
    let target: BaseViewLayoutTarget = { viewId: 'v1', expectedLayoutRevision: 3 };
    const updateLayoutRevision = (next: number) => {
      target = { ...target, expectedLayoutRevision: next };
      source.value = { ...source.value, layoutTarget: target };
    };
    const refreshWindow = vi.fn();
    const scope = effectScope();
    const built = scope.run(() => {
      const history = useTableUndoHistory({
        containerId: ref('base_partial'),
        source,
        updateLayoutRevision,
      });
      const menu = useGridColumnMenu({
        source,
        containerId: ref('base_partial'),
        resolvedColumns: computed(() => [code()]),
        hiddenColumns: computed(() => []),
        getLayoutTarget: () => target,
        updateLayoutRevision,
        hideColumn: async () => true,
        restoreHiddenColumn: async () => true,
        refreshWindow,
        countTableRows: async () => 0,
        onRecordColumnUndo: step => history.recordStep(step),
      });
      return { history, menu };
    });
    if (!built) throw new Error('scope did not initialize');
    return {
      ...built,
      applied,
      refreshWindow,
      dispose: () => {
        scope.stop();
        clearTableUndoHistory('base_partial');
      },
    };
  }

  it('records committed steps on failure, refreshes rows, and does not repeat them after the user retries', async () => {
    const t = setup();
    try {
      t.menu.openEditDialog(code());
      t.menu.updateEditDraft({ draftName: '款号', multiline: true, unique: true });
      expect(await t.menu.submitEdit()).toBe(false);

      expect(t.menu.activeDialog.value?.error).toBe('此列已有 1 条重复记录，去重后才能开启。');
      expect(t.refreshWindow).toHaveBeenCalled();
      expect(t.history.toolbarState.value.canUndo).toBe(true);
      expect(t.applied.map(req => req.kind)).toEqual(['rename', 'format', 'unique']);

      expect(await t.menu.submitEdit()).toBe(true);
      expect(t.menu.activeDialog.value).toBeNull();
      expect(t.applied.map(req => req.kind)).toEqual([
        'rename',
        'format',
        'unique',
        'unique',
      ]);
      // 重试只补失败的步骤；已提交的改名和格式没有再次写入或记录。
      const appliedBeforeUndo = t.applied.length;
      let undoCount = 0;
      while (t.history.toolbarState.value.canUndo) {
        const result = await t.history.undo();
        expect(result.performed).toBe(true);
        undoCount += 1;
      }
      expect(undoCount).toBe(2);
      expect(t.applied.slice(appliedBeforeUndo).map(req => req.kind)).toEqual(['format', 'undo']);
    } finally {
      t.dispose();
    }
  });

  it('makes steps that already committed in a failed dialog save undoable right away', async () => {
    const t = setup();
    try {
      t.menu.openEditDialog(code());
      t.menu.updateEditDraft({ draftName: '款号', multiline: true, unique: true });
      expect(await t.menu.submitEdit()).toBe(false);
      expect(t.history.toolbarState.value.canUndo).toBe(true);
      expect(await t.history.undo()).toMatchObject({ performed: true, appliedCount: 1 });
      expect(t.history.toolbarState.value.canUndo).toBe(true);
      expect(await t.history.undo()).toMatchObject({ performed: true, appliedCount: 1 });
      expect(t.history.toolbarState.value.canUndo).toBe(false);
    } finally {
      t.dispose();
    }
  });
});

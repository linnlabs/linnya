import { BASE_COLUMN_TYPE_IDS, isSystemColumn } from '@plugin/base/shared';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_GRID_CELL_EDITOR_REGISTRY,
  applyEditWriteReceipt,
  attachEditConflict,
  beginCellEdit,
  computeMultilineEditorMaxHeight,
  extractConflictLatestSync,
  isDirectTypeStartKey,
  prepareConflictUseMine,
  prepareDirectValueCommit,
  prepareEditCommit,
  resolveCellEditorRegistration,
  resolveRowHeightLineClamp,
  shouldBlockEditKeyForIme,
  shouldOpenMultilineEditorUpward,
  shouldUseMultilineEditor,
  updateEditDraft,
  updateEditDraftValue,
} from './cellEditors';

describe('cellEditors', () => {
  it('registers every column type and degrades unregistered types in custom registries to readonly', () => {
    for (const typeId of BASE_COLUMN_TYPE_IDS) {
      const reg = resolveCellEditorRegistration(DEFAULT_GRID_CELL_EDITOR_REGISTRY, typeId);
      expect(reg.typeId).toBe(typeId);
      // 系统列只由系统写入，格子不可编辑，按键也不直接进编辑。
      expect(reg.editable).toBe(!isSystemColumn(typeId));
      if (isSystemColumn(typeId)) expect(reg.allowDirectType).toBe(false);
    }

    const textReg = resolveCellEditorRegistration(DEFAULT_GRID_CELL_EDITOR_REGISTRY, 'text');
    expect(textReg.align).toBe('left');
    expect(textReg.parseDraft('00123')).toEqual({ ok: true, value: '00123' });

    const numberReg = resolveCellEditorRegistration(DEFAULT_GRID_CELL_EDITOR_REGISTRY, 'number');
    expect(numberReg.align).toBe('right');
    expect(numberReg.numeric).toBe(true);
    expect(numberReg.parseDraft('  42.5 ')).toEqual({ ok: true, value: 42.5 });
    expect(numberReg.parseDraft('')).toEqual({ ok: true, value: null });
    expect(numberReg.parseDraft('12px').ok).toBe(false);

    // 周期等结构化列优先使用宿主 presentation 文字，不自算。
    const recReg = resolveCellEditorRegistration(DEFAULT_GRID_CELL_EDITOR_REGISTRY, 'recurrence');
    expect(
      recReg.formatDisplay(
        { kind: 'schedule', schedule: { kind: 'daily', time: '09:00' }, nextAt: null },
        { presentationText: '每天 09:00' }
      )
    ).toBe('每天 09:00');

    // 未登记在自定义登记表中的列类型降级为只读。
    const unregistered = resolveCellEditorRegistration({}, 'date');
    expect(unregistered.editable).toBe(false);
  });

  it('supports popover choice/structured editing with direct-typing filter and structured draft values', () => {
    const statusCol = {
      id: 'c_status',
      label: '状态',
      type: 'status' as const,
      width: 140,
      options: [
        { id: 'o1', name: '待办', category: 'todo' as const, color: 'gray' as const },
        { id: 'o2', name: '进行中', category: 'doing' as const, color: 'blue' as const },
      ],
    };
    const started = beginCellEdit({
      rowId: 'r1',
      columnId: 'c_status',
      columnType: 'status',
      column: statusCol,
      rowIndex: 1,
      currentValue: 'o1',
      expectedVersion: 2,
      initialText: '进',
      registry: DEFAULT_GRID_CELL_EDITOR_REGISTRY,
    });
    if (!started) throw new Error('expected status edit session');
    expect(started.interactionMode).toBe('popover');
    expect(started.filterQuery).toBe('进');
    expect(started.draftValue).toBe('o1');

    const updated = updateEditDraftValue(started, 'o2');
    const committed = prepareEditCommit(updated, DEFAULT_GRID_CELL_EDITOR_REGISTRY);
    expect(committed.kind).toBe('write');
    if (committed.kind === 'write') {
      expect(committed.value).toBe('o2');
    }

    expect(prepareDirectValueCommit(started, 'o1')).toEqual({ kind: 'unchanged' });
  });

  it('tracks edit lifecycle: entry, validation error retention, commit, and version conflict draft preservation', () => {
    const started = beginCellEdit({
      rowId: 'r10',
      columnId: 'c1',
      columnType: 'number',
      rowIndex: 10,
      currentValue: 120,
      expectedVersion: 2,
      registry: DEFAULT_GRID_CELL_EDITOR_REGISTRY,
    });
    if (!started) throw new Error('预期进入数字格编辑');
    expect(started.draft).toBe('120');

    // 未改动直接提交归类为 unchanged，不发多余写请求
    expect(prepareEditCommit(started, DEFAULT_GRID_CELL_EDITOR_REGISTRY)).toEqual({
      kind: 'unchanged',
    });

    // 输入非法数字时保留草稿并标错，不提交
    const badDraft = updateEditDraft(started, '面议');
    const invalid = prepareEditCommit(badDraft, DEFAULT_GRID_CELL_EDITOR_REGISTRY);
    expect(invalid.kind).toBe('invalid');
    if (invalid.kind === 'invalid') {
      expect(invalid.session.draft).toBe('面议');
      expect(invalid.session.errorMessage).toBe('base.grid.invalidNumber');
    }

    // 改为合法数字后产生写回请求，遇到版本冲突时保留草稿并提示原因
    const validDraft = updateEditDraft(badDraft, '250.5');
    const ready = prepareEditCommit(validDraft, DEFAULT_GRID_CELL_EDITOR_REGISTRY);
    expect(ready.kind).toBe('write');
    if (ready.kind !== 'write') throw new Error('预期合法写入');
    expect(ready.value).toBe(250.5);

    const conflict = applyEditWriteReceipt(ready.session, {
      ok: false,
      code: 'version_conflict',
      message: '行版本已变化，请重新读取。',
    });
    expect(conflict.done).toBe(false);
    if (!conflict.done) {
      expect(conflict.session.draft).toBe('250.5');
      expect(conflict.session.errorMessage).toContain('版本');
      expect(conflict.session.submitting).toBe(false);
    }

    const ok = applyEditWriteReceipt(ready.session, {
      ok: true,
      result: { rowId: 'r10', columnId: 'c1', version: 3 },
    });
    expect(ok).toEqual({ done: true, version: 3 });
  });

  it('“不允许重复”拒绝时保留输入，说明占用记录并记下它；改了输入后说明和入口一起清掉', () => {
    const started = beginCellEdit({
      rowId: 'r2',
      columnId: 'c_code',
      columnType: 'text',
      rowIndex: 1,
      currentValue: 'B01',
      expectedVersion: 4,
      registry: DEFAULT_GRID_CELL_EDITOR_REGISTRY,
    });
    if (!started) throw new Error('预期进入文字格编辑');
    const ready = prepareEditCommit(updateEditDraft(started, 'A01'), DEFAULT_GRID_CELL_EDITOR_REGISTRY);
    if (ready.kind !== 'write') throw new Error('预期合法写入');

    const rejected = applyEditWriteReceipt(ready.session, {
      ok: false,
      code: 'unique_conflict',
      message: '后端说明',
      conflict: { rowId: 'r1', title: '纸张' },
    });
    if (rejected.done) throw new Error('预期被拒');
    expect(rejected.session.draft).toBe('A01');
    expect(rejected.session.errorMessage).toBe('该值已用于“纸张”，此列不允许重复。');
    expect(rejected.session.uniqueConflict).toEqual({ rowId: 'r1' });

    const untitled = applyEditWriteReceipt(ready.session, {
      ok: false,
      code: 'unique_conflict',
      message: '后端说明',
      conflict: { rowId: 'r1', title: null },
    });
    if (untitled.done) throw new Error('预期被拒');
    expect(untitled.session.errorMessage).toBe('该值已用于“未命名记录”，此列不允许重复。');

    const edited = updateEditDraft(rejected.session, 'A02');
    expect(edited.errorMessage).toBeNull();
    expect(edited.uniqueConflict).toBeUndefined();
  });

  it('blocks Enter and Escape during IME composition and distinguishes direct typing keys', () => {
    expect(shouldBlockEditKeyForIme({ isComposing: true, key: 'Enter' }, false)).toBe(true);
    expect(shouldBlockEditKeyForIme({ isComposing: false, key: 'Enter' }, true)).toBe(true);
    expect(shouldBlockEditKeyForIme({ isComposing: false, key: 'Process', keyCode: 229 }, false)).toBe(
      true
    );
    expect(shouldBlockEditKeyForIme({ isComposing: false, key: 'Enter', keyCode: 13 }, false)).toBe(
      false
    );

    expect(
      isDirectTypeStartKey({ key: 'a', ctrlKey: false, metaKey: false, altKey: false, isComposing: false })
    ).toBe(true);
    expect(
      isDirectTypeStartKey({ key: ' ', ctrlKey: false, metaKey: false, altKey: false, isComposing: false })
    ).toBe(false);
    expect(
      isDirectTypeStartKey({ key: 'c', ctrlKey: true, metaKey: false, altKey: false, isComposing: false })
    ).toBe(false);
  });

  it('resolves row height line clamps and multiline editor bounds for 36/56/88 heights', () => {
    expect(resolveRowHeightLineClamp(36)).toBe(1);
    expect(resolveRowHeightLineClamp(56)).toBe(2);
    expect(resolveRowHeightLineClamp(88)).toBe(4);
    expect(resolveRowHeightLineClamp(128)).toBe(6);

    const textReg = resolveCellEditorRegistration(DEFAULT_GRID_CELL_EDITOR_REGISTRY, 'text');
    const numberReg = resolveCellEditorRegistration(DEFAULT_GRID_CELL_EDITOR_REGISTRY, 'number');

    expect(
      shouldUseMultilineEditor({ registration: textReg, rowHeight: 36, draft: '单行标题' })
    ).toBe(false);
    expect(
      shouldUseMultilineEditor({
        registration: textReg,
        columnMultiline: true,
        rowHeight: 36,
        draft: '长文本列',
      })
    ).toBe(true);
    expect(
      shouldUseMultilineEditor({ registration: textReg, rowHeight: 56, draft: '普通文本' })
    ).toBe(true);
    expect(
      shouldUseMultilineEditor({
        registration: textReg,
        columnMultiline: false,
        rowHeight: 88,
        draft: '显式单行文本',
      })
    ).toBe(false);
    expect(
      shouldUseMultilineEditor({
        registration: textReg,
        columnMultiline: false,
        rowHeight: 88,
        draft: '含换行\n仍按单行',
      })
    ).toBe(false);
    expect(
      shouldUseMultilineEditor({ registration: textReg, rowHeight: 36, draft: '第一行\n第二行' })
    ).toBe(true);
    expect(
      shouldUseMultilineEditor({
        registration: numberReg,
        columnMultiline: true,
        rowHeight: 88,
        draft: '123',
      })
    ).toBe(false);

    expect(computeMultilineEditorMaxHeight(720, 56)).toBe(360);
    expect(computeMultilineEditorMaxHeight(120, 88)).toBe(88);

    // 位于视口顶部时向下展开，贴近底部且上方空间更宽裕时向上展开。
    expect(
      shouldOpenMultilineEditorUpward({
        cellPhysicalTop: 0,
        physicalScrollTop: 0,
        viewportHeight: 688,
        rowHeight: 56,
        maxEditorHeight: 344,
      })
    ).toBe(false);
    expect(
      shouldOpenMultilineEditorUpward({
        cellPhysicalTop: 620,
        physicalScrollTop: 0,
        viewportHeight: 688,
        rowHeight: 56,
        maxEditorHeight: 344,
      })
    ).toBe(true);
  });

  it('attaches remote latest value on version conflict and transitions cleanly for use-mine vs use-latest', () => {
    const started = beginCellEdit({
      rowId: 'r5',
      columnId: 'c0',
      columnType: 'text',
      rowIndex: 5,
      currentValue: '旧标题',
      expectedVersion: 1,
      registry: DEFAULT_GRID_CELL_EDITOR_REGISTRY,
    });
    if (!started) throw new Error('expected edit session');
    const edited = updateEditDraft(started, '我的新标题');

    const withConflict = attachEditConflict(
      edited,
      { latestValue: '对方最新标题', latestVersion: 4 },
      DEFAULT_GRID_CELL_EDITOR_REGISTRY
    );
    expect(withConflict.draft).toBe('我的新标题');
    expect(withConflict.errorMessage).toBeNull();
    expect(withConflict.conflict).toEqual({
      latestValue: '对方最新标题',
      latestDisplay: '对方最新标题',
      latestVersion: 4,
      rowMissing: false,
    });

    // 携带后端版本冲突原文时，冲突面板必须保留该消息供用户与宿主诊断查看。
    const conflictReceipt = applyEditWriteReceipt(edited, {
      ok: false,
      code: 'version_conflict',
      message: '行版本已变为 4。',
    });
    expect(conflictReceipt.done).toBe(false);
    if (!conflictReceipt.done) {
      const withMessage = attachEditConflict(
        conflictReceipt.session,
        { latestValue: '对方最新标题', latestVersion: 4 },
        DEFAULT_GRID_CELL_EDITOR_REGISTRY
      );
      expect(withMessage.conflict?.message).toBe('行版本已变为 4。');
    }

    // 选择“用我的”：基准版本推进到 4，保留用户草稿以便重提
    const useMine = prepareConflictUseMine(withConflict);
    expect(useMine?.expectedVersion).toBe(4);
    expect(useMine?.initialValue).toBe('对方最新标题');
    expect(useMine?.draft).toBe('我的新标题');
    expect(useMine?.conflict).toBeNull();

    // 选择“用最新的”：提取远端最新值与版本写回本地缓存
    expect(extractConflictLatestSync(withConflict)).toEqual({
      rowId: 'r5',
      columnId: 'c0',
      value: '对方最新标题',
      version: 4,
      rowMissing: false,
    });

    // 行已被删除时禁止“用我的”覆盖
    const missingConflict = attachEditConflict(
      edited,
      { latestValue: null, latestVersion: 0, rowMissing: true },
      DEFAULT_GRID_CELL_EDITOR_REGISTRY
    );
    expect(prepareConflictUseMine(missingConflict)).toBeNull();
  });
});

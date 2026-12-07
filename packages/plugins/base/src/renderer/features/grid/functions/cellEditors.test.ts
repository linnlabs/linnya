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
  prepareEditCommit,
  resolveCellEditorRegistration,
  resolveRowHeightLineClamp,
  shouldBlockEditKeyForIme,
  shouldOpenMultilineEditorUpward,
  shouldUseMultilineEditor,
  updateEditDraft,
} from './cellEditors';

describe('cellEditors', () => {
  it('resolves registered text/number editors and degrades unregistered types to readonly', () => {
    const textReg = resolveCellEditorRegistration(DEFAULT_GRID_CELL_EDITOR_REGISTRY, 'text');
    expect(textReg.editable).toBe(true);
    expect(textReg.align).toBe('left');
    expect(textReg.parseDraft('00123')).toEqual({ ok: true, value: '00123' });

    const numberReg = resolveCellEditorRegistration(DEFAULT_GRID_CELL_EDITOR_REGISTRY, 'number');
    expect(numberReg.editable).toBe(true);
    expect(numberReg.align).toBe('right');
    expect(numberReg.numeric).toBe(true);
    expect(numberReg.parseDraft('  42.5 ')).toEqual({ ok: true, value: 42.5 });
    expect(numberReg.parseDraft('')).toEqual({ ok: true, value: null });
    expect(numberReg.parseDraft('12px').ok).toBe(false);

    const dateReg = resolveCellEditorRegistration(DEFAULT_GRID_CELL_EDITOR_REGISTRY, 'date');
    expect(dateReg.editable).toBe(false);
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

import { describe, expect, it } from 'vitest';
import {
  DEFAULT_GRID_CELL_EDITOR_REGISTRY,
  applyEditWriteReceipt,
  beginCellEdit,
  isDirectTypeStartKey,
  prepareEditCommit,
  resolveCellEditorRegistration,
  shouldBlockEditKeyForIme,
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
});

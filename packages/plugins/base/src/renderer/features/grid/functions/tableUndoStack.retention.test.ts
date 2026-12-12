import { expect, it } from 'vitest';
import { createTableUndoStackState, pushTableUndoStep, type TableUndoStep } from './tableUndoStack';

it('retains only rows still reachable from undo and redo after eviction or a new edit', () => {
  const state = createTableUndoStackState();
  const step = (rowId: string, version: number): TableUndoStep => ({
    kind: 'addRows',
    rows: [{ rowId, baseVersion: version - 1, version }],
  });
  const redo = step('redo-only', 1);
  for (const edit of [step('expired', 1), step('keep', 1), redo]) pushTableUndoStep(state, edit, 2);
  expect([...state.rows.keys()]).toEqual(['keep', 'redo-only']);
  state.undoStack.pop();
  state.redoStack.push(redo);
  pushTableUndoStep(state, step('keep', 2), 2);
  expect([...state.rows.keys()]).toEqual(['keep']);
  expect(state.redoStack).toHaveLength(0);
  pushTableUndoStep(state, step('new', 1), 2);
  expect(state.rows.get('keep')?.version).toBe(2);
});

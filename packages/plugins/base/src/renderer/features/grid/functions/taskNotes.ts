import type { BaseGridTaskNoteEntry } from '../definitions/taskTypes';

export const TASK_NOTES_DEFAULT_VISIBLE_LIMIT = 3;

export interface SlicedTaskNotes {
  readonly all: readonly BaseGridTaskNoteEntry[];
  readonly recent: readonly BaseGridTaskNoteEntry[];
  readonly older: readonly BaseGridTaskNoteEntry[];
  readonly hiddenCount: number;
}

/**
 * 过滤空白说明并按时间倒序排列（有效时间戳优先，同时间戳保原序），
 * 默认只展开最近 3 条，其余交由详情面板折叠。
 */
export function sortAndSliceTaskNotes(
  notes: readonly BaseGridTaskNoteEntry[] | undefined,
  maxVisible = TASK_NOTES_DEFAULT_VISIBLE_LIMIT
): SlicedTaskNotes {
  if (!notes || notes.length === 0) {
    return { all: [], recent: [], older: [], hiddenCount: 0 };
  }
  const indexed = notes
    .filter(entry => entry.note.trim().length > 0)
    .map((entry, index) => ({ entry, index }));

  indexed.sort((a, b) => {
    const aTime = a.entry.createdAt;
    const bTime = b.entry.createdAt;
    const aValid = aTime !== null && Number.isFinite(aTime);
    const bValid = bTime !== null && Number.isFinite(bTime);
    if (aValid && bValid && aTime !== bTime) {
      return bTime - aTime;
    }
    if (aValid !== bValid) {
      return aValid ? -1 : 1;
    }
    return a.index - b.index;
  });

  const all = indexed.map(item => item.entry);
  const limit = Math.max(0, maxVisible);
  const recent = all.slice(0, limit);
  const older = all.slice(limit);
  return {
    all,
    recent,
    older,
    hiddenCount: older.length,
  };
}

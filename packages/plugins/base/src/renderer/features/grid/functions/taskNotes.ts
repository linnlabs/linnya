import type { GridTranslateFn } from '../definitions/gridMessages';
import { defaultTaskTranslate, formatTaskMessage } from '../definitions/taskMessages';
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

/**
 * 交接说明（释放时写给下一位领取者的话）单独成组：它不是对交付的审核，
 * 混在退回意见和交付说明里会让人误以为是审核结论。
 */
export function splitHandoffNotes(notes: readonly BaseGridTaskNoteEntry[] | undefined): {
  readonly review: readonly BaseGridTaskNoteEntry[];
  readonly handoff: readonly BaseGridTaskNoteEntry[];
} {
  const review: BaseGridTaskNoteEntry[] = [];
  const handoff: BaseGridTaskNoteEntry[] = [];
  for (const entry of notes ?? []) (entry.kind === 'release' ? handoff : review).push(entry);
  return { review, handoff };
}

/**
 * 留言署名由后端的 `authorKind` 与真实名称 `authorLabel` 决定，不再按退回/交付类型反推身份：
 * 用户按界面语言显示“用户”，具名 Agent/外部执行者显示登记名称，无名 Agent 显示“Agent”。
 */
export function formatTaskNoteAuthor(
  entry: Pick<BaseGridTaskNoteEntry, 'authorKind' | 'authorLabel'>,
  translate: GridTranslateFn = defaultTaskTranslate
): string | null {
  if (entry.authorKind === 'user') {
    return formatTaskMessage(translate, 'base.grid.task.noteAuthorUser');
  }
  const label = entry.authorLabel?.trim();
  if (label) return label;
  if (entry.authorKind === 'agent') {
    return formatTaskMessage(translate, 'base.grid.task.noteAuthorAgent');
  }
  return null;
}

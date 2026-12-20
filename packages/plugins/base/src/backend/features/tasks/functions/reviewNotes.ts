import type { BaseGridTaskActionKind } from '../../../../shared/definitions/tasks';

export function defaultReviewNote(action: BaseGridTaskActionKind): string {
  if (action === 'reclaim') return '用户已将任务移回待办。';
  if (action === 'cancel') return '用户已取消任务。';
  return '';
}

const changedPrefix = '用户将状态改为「';
const changedSuffix = '」，领取结束。';

export function statusEditNote(label: string | undefined): string {
  return label ? `${changedPrefix}${label}${changedSuffix}` : '用户清空状态，领取结束。';
}

/** 旧审核没有单独的自动说明标记。按写入时的模板识别，选项后来可能已经被改名或删除。 */
export function userReviewNote(action: BaseGridTaskActionKind, note: string): string | null {
  if (note === defaultReviewNote(action)) return null;
  if (action === 'reclaim' && (note === statusEditNote(undefined)
    || (note.startsWith(changedPrefix) && note.endsWith(changedSuffix)))) return null;
  return note.trim() || null;
}

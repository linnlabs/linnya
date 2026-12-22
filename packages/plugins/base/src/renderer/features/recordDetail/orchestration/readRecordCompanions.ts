import type { BaseGridTableSource } from '../../grid';
import type {
  BaseRecordDetailCompanions,
  RecordCompanionRead,
} from '../definitions/recordDetailTypes';

/** 把一项附属读取收成结果值：它失败时记录照常显示，不能让整次读取跟着失败。 */
export async function settleCompanionRead<T>(read: Promise<T>): Promise<RecordCompanionRead<T>> {
  try {
    return { ok: true, value: await read };
  } catch (error) {
    return { ok: false, error };
  }
}

/** 同时读取一条记录的全部附属内容。 */
export async function readRecordCompanions(
  table: BaseGridTableSource,
  rowId: string
): Promise<BaseRecordDetailCompanions> {
  const { source, containerId, tasks } = table;
  const [history, backlinks, taskNotes] = await Promise.all([
    source.readHistory ? settleCompanionRead(source.readHistory(containerId, rowId)) : null,
    source.readBacklinks ? settleCompanionRead(source.readBacklinks(containerId, rowId)) : null,
    tasks?.readNotes ? settleCompanionRead(tasks.readNotes(containerId, rowId)) : null,
  ]);
  return { history, backlinks, taskNotes };
}

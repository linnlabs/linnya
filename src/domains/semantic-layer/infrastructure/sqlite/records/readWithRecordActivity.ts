import type Database from 'better-sqlite3';
import { recordActivityDue } from '@app/schemas/semantic-field-values';
import { createWorkspaceWriteTransaction } from '../../../../../infra/sqlite/workspaceWriteTransaction';
import { callingConversation } from './recordActivity';

type ReadActivity = (id: string, owner: string | null, last: number | null) => number | null;

/** 先读已通过项目/回收检查的行。只有实际交付了一条到期的自有行才取写锁并重新读取，
 * 这样浏览别人的行不挡写者，另一连接同时释放或移动行也不会续到过期的读快照。 */
export function createRecordActivityRead(db: Database.Database, touch: (id: string, at: number) => boolean) {
  const unchanged: ReadActivity = (_id, _owner, last) => last;
  return function read<T>(load: (activity: ReadActivity) => T): T {
    const conversation = callingConversation();
    if (!conversation) return load(unchanged);
    const at = Date.now();
    let due = false;
    const result = load((_id, owner, last) => {
      if (recordActivityDue(owner,last,conversation,at)) due = true;
      return last;
    });
    if (!due) return result;
    return createWorkspaceWriteTransaction(db, () => {
      const now = Date.now();
      return load((id,owner,last) => recordActivityDue(owner,last,conversation,now) && touch(id,now) ? now : last);
    })();
  };
}

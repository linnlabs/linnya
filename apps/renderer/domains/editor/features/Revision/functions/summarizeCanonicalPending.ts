import type { CanonicalPendingSession } from '../definitions/revision';

/** 各组从同一份待审记录派生。计数是否齐全与是否仍在等候投影是两个独立条件。 */
export function summarizeCanonicalPending(
  sessions: Readonly<Record<string, CanonicalPendingSession>>,
  blockIds: readonly string[],
) {
  let insertCount = 0, deleteCount = 0;
  let deferred = false, failed = false, complete = true;
  for (const id of blockIds) {
    const session = sessions[id];
    deferred ||= session.projection === 'deferred';
    failed ||= session.projection === 'failed';
    if (session.diffStats) {
      insertCount += session.diffStats.insertCount;
      deleteCount += session.diffStats.deleteCount;
    } else {
      complete = false;
    }
  }
  return { insertCount, deleteCount, deferred, failed, complete };
}

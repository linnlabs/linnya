import type Database from 'better-sqlite3';
import { createWorkspaceWriteTransaction } from '../../../../../infra/sqlite/workspaceWriteTransaction';
import { planPositionCompaction } from '../../../features/records/functions/planPositionCompaction';

type Job = { id: string; data: number; ordering: number };
export function createRecordPositionMaintenance(db: Database.Database) {
  const next = db.prepare<[], Job>(`SELECT c.id,c.data_revision AS data,c.order_revision AS ordering
    FROM semantic_record_position_jobs j JOIN semantic_record_containers c ON c.id=j.container_id ORDER BY j.container_id LIMIT 1`);
  const positions = db.prepare<
    [string],
    { id: string; position_key: string }
  >(`SELECT id,position_key FROM semantic_records
    WHERE container_id=? ORDER BY position_key,id`);
  const update = db.prepare('UPDATE semantic_records SET position_key=? WHERE id=?');
  let plan:
    | { job: Job; changes: ReturnType<typeof planPositionCompaction>; offset: number }
    | undefined;
  const matches = (a: Job, b: Job) =>
    a.id === b.id && a.data === b.data && a.ordering === b.ordering;
  const prepare = db.transaction(() => {
    const job = next.get();
    if (!job) return undefined;
    if (plan && matches(plan.job, job)) return plan;
    return { job, changes: planPositionCompaction(positions.all(job.id)), offset: 0 };
  }).deferred;
  const publish = createWorkspaceWriteTransaction(
    db,
    (work: NonNullable<typeof plan>, limit: number) => {
      const job = next.get();
      // 其他连接在批间可能插行或拖动。废弃旧计划，在下一次读事务按新次序重算。
      if (!job || !matches(job, work.job)) return;
      for (const { id, key } of work.changes.slice(work.offset, work.offset + limit))
        update.run(key, id);
      db.prepare(
        'UPDATE semantic_record_containers SET order_revision=order_revision+1 WHERE id=?'
      ).run(job.id);
      if (work.offset + limit >= work.changes.length)
        db.prepare('DELETE FROM semantic_record_position_jobs WHERE container_id=?').run(job.id);
      return { ...work, offset: work.offset + limit, job: { ...job, ordering: job.ordering + 1 } };
    }
  );
  return {
    pending: () => !!next.get(),
    step(limit: number) {
      const work = prepare();
      plan = work && publish(work, limit);
      return !!next.get();
    },
  };
}

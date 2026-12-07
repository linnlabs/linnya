import { projectTrashVersion } from '../functions/projectTrashVersion';
import { setImmediate } from 'node:timers/promises';
import type Database from 'better-sqlite3';
import type { ProjectTrashRequest, ProjectTrashResult } from '@app/schemas';
import {
  planRecordPurge,
  reservePurgeRecords,
  rememberPurgeHistory,
  purgeSchemaChangeHistoryBatch,
  forgetPurgeHistory,
  purgeRecordBatch,
} from 'src/domains/semantic-layer';
import { trashDocumentProjection } from 'src/features/workspace/recycle-bin/infrastructure/workspaceTrash';
import {
  planNodePurge,
  purgeNodeBatch,
  reservePurgeNodes,
  releasePurgeLocations,
} from 'src/features/workspace/recycle-bin/infrastructure/purgeWorkspaceNodes';
import { createWorkspaceWriteTransaction } from 'src/infra/sqlite/workspaceWriteTransaction';
import {
  readPurgeJob,
  startPurgeJob,
  finishPurgeJob,
  advancePurgeHistory,
} from '../../../adapters/persistence/project-trash/purgeJobs';

type Request = Extract<
  ProjectTrashRequest,
  { action: 'preview_clear' | 'confirm_clear' | 'purge' }
>;
const batchSize = 50;
function preparePurge(db: Database.Database, request: Request): ProjectTrashResult {
  const { projectId } = request;
  const item = request.action === 'purge' ? request.item : null;
  const job = readPurgeJob(db, projectId);
  if (job) {
    const counts = { documents: job.documents, records: job.records };
    if (
      (request.action === 'confirm_clear' && job.version === request.version) ||
      (item && job.item_kind === item.kind && job.item_id === item.id)
    )
      return { kind: 'preview', version: job.version, counts };
    return { kind: 'purge_pending', version: job.version, counts };
  }
  const nodes = item?.kind === 'record' ? [] : planNodePurge(db, projectId, item?.id);
  if (nodes.some(n => n.blocked)) return { kind: 'purge_blocked' };
  const records = planRecordPurge(
    db,
    trashDocumentProjection,
    projectId,
    nodes.map(n => n.id),
    item?.kind === 'record' ? { id: item.id } : item ? 'containers' : 'all'
  );
  const counts = { documents: nodes.length, records: records.length };
  const version = projectTrashVersion(projectId, item, nodes, records);
  if (request.action === 'preview_clear') return { kind: 'preview', version, counts };
  if (request.action === 'confirm_clear' && version !== request.version)
    return { kind: 'stale_preview' };
  if (!counts.documents && !counts.records) return { kind: 'purged', counts };
  startPurgeJob(db, projectId, {
    version,
    item_kind: item?.kind ?? null,
    item_id: item?.id ?? null,
    ...counts,
  });
  reservePurgeNodes(db, version, nodes, [...new Set(records.map(r => r.container_id))]);
  reservePurgeRecords(db, version, records);
  rememberPurgeHistory(db, projectId, version, nodes, records);
  return { kind: 'preview', version, counts };
}
export async function purgeProjectTrash(
  db: Database.Database,
  request: Request
): Promise<ProjectTrashResult> {
  if (request.action === 'preview_clear')
    return db.transaction(() => preparePurge(db, request)).deferred();
  const plan = createWorkspaceWriteTransaction(db, () => preparePurge(db, request))();
  if (plan.kind !== 'preview') return plan;
  const { version, counts } = plan;
  const step = createWorkspaceWriteTransaction(db, () => {
    const job = readPurgeJob(db, request.projectId);
    if (!job || job.version !== version) return false;
    // 重复确认可以协助消费同一清单。最后一批和清单收尾在同一事务内提交。
    const rows = purgeRecordBatch(db, version, batchSize);
    if (
      rows === batchSize ||
      purgeNodeBatch(db, request.projectId, version, batchSize - rows) === batchSize - rows
    )
      return true;
    const after = purgeSchemaChangeHistoryBatch(db, version, job.history_after);
    if (after !== null) {
      advancePurgeHistory(db, request.projectId, after);
      return true;
    }
    forgetPurgeHistory(db, version);
    releasePurgeLocations(db, version);
    finishPurgeJob(db, request.projectId, version);
    return false;
  });
  while (step()) await setImmediate();
  return { kind: 'purged', counts };
}

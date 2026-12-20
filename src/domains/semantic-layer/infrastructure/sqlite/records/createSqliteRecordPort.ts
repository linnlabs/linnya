import { RecordUniqueConflict } from './recordUniqueKeys';
import { createRecordFieldDuplicator } from './duplicateRecordField';
import { createWorkspaceWriteTransaction } from '../../../../../infra/sqlite/workspaceWriteTransaction';
import { callingConversation, createRecordActivity } from './recordActivity';
import { recordPendingPurge } from './purgeRecords';
import { setRecordTrashState } from './recordTrash';
import { readDocumentRecordTag } from './documentRecordTags';
import { subscribeToRecordChanges } from './recordSubscriptions';
import {storeCellSource} from './recordCellSources';
import {recordFieldVisible} from './fieldOrder';
import type { SemanticRecordCellSource } from '@linnya/plugin-host-contract/backend/semanticRecords';
import type Database from 'better-sqlite3';
import { recordActivityDue, recordClaimFailure, SemanticLayerError, SemanticTargetSchema } from '@app/schemas/semantic-field-values';
import type {
  SemanticRecordClaimRevocation,
  SemanticRecordAssertion,
  SemanticRecordChange,
  SemanticRecordHistoryActor,
  SemanticRecordPort,
  SemanticRecordWriteResult,
} from '@linnya/plugin-host-contract/backend/semanticRecords';
import { currentActionActor, readRecordValueChanges } from '../../../../action-ledger';
import { readRecordHistory } from './recordHistory';
import type { SqliteSemanticLayer } from '../createSqliteSemanticLayer';
import type { RecordContainerAccess } from '../../../features/records/definitions/recordStorage';
import { cellSource, generatedSource } from '../../../features/records/definitions/recordReceipts';
import { recordCaller } from '../../../features/records/functions/recordRequestIdentity';
import { createSqliteRecordCollection } from './createSqliteRecordCollection';
import { createRecordBatchWriter } from './recordBatchWriter';
import { projectRecordRows } from './recordProjection';
import { canReadContainer } from './recordPositions';

// 通知正文与摘要由 Host 在写入回调中保存，记录层只接收本次变更。
type ClaimRevocationWrite = Pick<SemanticRecordClaimRevocation, 'id' | 'expectedRevision' | 'cells'>;
type OnClaimRevoked = (conversationId: string, receipt: { id: string; revision: number }) => void;

export function createSqliteRecordPort(
  db: Database.Database,
  project: string,
  layer: SqliteSemanticLayer,
  access: RecordContainerAccess & { tagIds(containerId: string): readonly string[] }
): Omit<SemanticRecordPort, 'revokeClaim'> & {
  revokeClaim(change: ClaimRevocationWrite, onWritten?: OnClaimRevoked): SemanticRecordWriteResult;
} {
  const activity = createRecordActivity(db);
  const rows = createSqliteRecordCollection(db, project, access);
  const lookup = db.prepare<
    [string],
    {
      containerId: string;
      positionKey: string;
      deleted_at: number | null;
      revision: number;
      claimedByConversationId: string | null;
      lastActivityAt: number | null;
    }
  >(`SELECT r.container_id AS containerId,r.position_key AS positionKey,r.deleted_at,v.revision,a.claimed_by AS claimedByConversationId,a.last_activity AS lastActivityAt
    FROM semantic_records r JOIN semantic_object_values v ON v.object_kind='record' AND v.object_id=r.id
    LEFT JOIN semantic_record_activity a ON a.record_id=r.id WHERE r.id=?`);
  const containers = db.prepare<[], { id: string }>('SELECT id FROM semantic_record_containers');
  const sourceFor = db.prepare<[string, string, string], { source_json: string }>(
    `SELECT source_json FROM semantic_record_cell_sources s JOIN semantic_properties p ON p.id=s.field_id AND p.deleted_at IS NULL
     WHERE s.record_id=? AND s.field_id=? AND ${recordFieldVisible('s.record_id')}`
  );
  const sourcesFor = db.prepare<[string, string, string], { record_id: string; field_id: string; source_json: string }>(
    `SELECT s.record_id,s.field_id,s.source_json FROM json_each(?) ids
     CROSS JOIN semantic_records r ON r.id=ids.value AND r.container_id=?
     CROSS JOIN semantic_record_cell_sources s ON s.record_id=r.id
     JOIN semantic_properties p ON p.id=s.field_id AND p.deleted_at IS NULL
     WHERE s.field_id IN (SELECT value FROM json_each(?))
       AND ${recordFieldVisible('s.record_id', "'record'", 's.field_id')}`
  );
  const active = (id: string) => canReadContainer(access, project, id);
  function actual(assertion: SemanticRecordAssertion) {
    if (assertion.kind === 'query_count') {
      const { containerId } = assertion.query;
      try {
        if (containerId !== undefined)
          return active(containerId) ? rows.count({ ...assertion.query,containerId }).total : null;
        return containers
          .all()
          .reduce((sum, { id }) => sum + rows.count({ ...assertion.query,containerId: id }).total, 0);
      } catch (error) {
        if (error instanceof SemanticLayerError && error.code === 'invalid_query') return null;
        throw error;
      }
    }
    const ref = assertion.object;
    if (ref.kind === 'record') {
      const row = lookup.get(ref.id);
      return row && row.deleted_at === null && active(row.containerId) ? row.revision : null;
    }
    const doc = access.documents.read(ref.id);
    return doc && doc.projectId === project && doc.deletedAt === null && doc.nodeType !== 'folder'
      ? layer.readObject(project, ref).revision
      : null;
  }
  function cells(
    change: Extract<SemanticRecordChange, { kind: 'create' | 'set' }>, revoke = false,
  ): SemanticRecordWriteResult {
    const sources = new Map<string, SemanticRecordCellSource>();
    const caller = recordCaller(currentActionActor());
    for (const [fieldId, cell] of Object.entries(change.cells)) {
      const source = cell.source ?? caller.source;
      const json = JSON.stringify(source);
      if (Buffer.byteLength(json) > 4096) return { kind: 'source_too_large', fieldId };
      if (cell.source !== undefined && !generatedSource.safeParse(cell.source).success)
        return { kind: 'invalid_cell', fieldId };
      sources.set(fieldId, source);
    }
    const patch = Object.fromEntries(
      Object.entries(change.cells).map(([field, cell]) => [field, cell.value])
    );
    function save(id: string, initialTags?: readonly string[]) {
      const write = { ref: { kind: 'record', id } as const, projectId: project, expectedRevision: change.expectedRevision };
      const { revision } = revoke ? layer.revokeRecordClaim(write, patch) : layer.writeRecordValues(write, patch, initialTags);
      for (const [field, source] of sources) storeCellSource(db,id,field,source);
      return { id, revision };
    }
    try {
      const receipt =
        change.kind === 'set'
          ? save(change.id)
          : rows.create(change.containerId, change.positionKey, id =>
              save(id, access.tagIds(change.containerId))
            );
      return { kind: 'written', receipt };
    } catch (error) {
      if (error instanceof RecordUniqueConflict) return error.failure;
      if (!(error instanceof SemanticLayerError)) throw error;
      if (change.kind === 'create' && error.code === 'unknown_tag') return {kind:'container_unavailable',containerId:change.containerId};
      const fieldId = error.details?.fieldId;
      if (typeof fieldId !== 'string') throw error;
      const target = SemanticTargetSchema.safeParse(error.details?.target);
      if (target.success) return { kind: 'target_unavailable', fieldId, target: target.data };
      if (
        error.code === 'readonly_property' &&
        (error.details?.system === true || fieldId === 'claimedByConversationId' || fieldId === 'lastActivityAt')
      )
        return { kind: 'readonly_system_field', fieldId };
      return { kind: 'invalid_cell', fieldId };
    }
  }
  function revokedFailure(change: SemanticRecordChange) {
    if (change.kind === 'create' || !activity.revoked(change.id, callingConversation())) return null;
    const row = lookup.get(change.id);
    if (!row || !active(row.containerId) || (change.kind === 'claim' && row.revision === change.expectedRevision)) return null;
    return { kind: 'claim_revoked', id: change.id, currentRevision: row.revision } as const;
  }
  function apply(change: SemanticRecordChange, revocation?: { onWritten?: OnClaimRevoked }): SemanticRecordWriteResult {
    if (change.kind === 'create' || change.kind === 'move') {
      if (!change.positionKey) return { kind: 'invalid_position' };
    }
    if (change.kind === 'create')
      return active(change.containerId)
        ? cells(change)
        : { kind: 'container_unavailable', containerId: change.containerId };
    const { id } = change;
    const row = lookup.get(id);
    const doc = row && access.documents.read(row.containerId);
    if (!row || !doc || doc.projectId !== project || !access.acceptsRecords(doc.nodeType))
      return { kind: 'record_unavailable', id };
    if (doc.deletedAt !== null)
      return { kind: 'container_unavailable', containerId: row.containerId };
    if (change.kind === 'restore' && recordPendingPurge(db,id)) return {kind:'record_unavailable',id};
    const revoked = revokedFailure(change);
    if (revoked) return revoked;
    if (change.kind === 'claim' || change.kind === 'release') {
      if (row.deleted_at !== null) return {kind:'record_unavailable',id};
      const failure = recordClaimFailure(id,row.revision,row.claimedByConversationId,callingConversation());
      if (failure) return failure;
    }
    if (row.revision !== change.expectedRevision)
      return { kind: 'revision_conflict', id, currentRevision: row.revision };
    const inTrash = row.deleted_at !== null;
    if (inTrash && (change.kind === 'set' || change.kind === 'move'))
      return { kind: 'record_unavailable', id };
    // 写批已持锁；后续业务拒绝会随保存点一起撤销本次续时。释放本身会清空活动列。
    const at = Date.now();
    if (change.kind !== 'release' && change.kind !== 'trash' &&
        recordActivityDue(row.claimedByConversationId,row.lastActivityAt,callingConversation(),at)) activity.touch(id,at);
    if (change.kind === 'claim' || change.kind === 'release') {
      const ref = {kind:'record',id} as const;
      const {revision} = layer.setRecordClaim({ref,projectId:project,expectedRevision:row.revision},change.kind === 'claim');
      return {kind:'written',receipt:{id,revision}};
    }
    if (change.kind === 'set') {
      if (!revocation) return cells(change);
      const owner = row.claimedByConversationId;
      if (!owner) return { kind: 'not_claimed', id, currentRevision: row.revision };
      const result = cells(change, true);
      if (result.kind === 'written') revocation.onWritten?.(owner, result.receipt);
      return result;
    }
    if (change.kind === 'move') {
      const receipt = rows.move(id,row.revision,change.positionKey);
      if (change.positionKey !== row.positionKey) layer.recordLifecycleAction(project,id,'move',row.revision,row.revision);
      return {kind:'written',receipt};
    }
    let revision = row.revision;
    if (inTrash !== (change.kind === 'trash')) {
      try {
        revision = setRecordTrashState(db,layer,project,id,revision,change.kind);
      } catch (error) {
        if (error instanceof RecordUniqueConflict) return error.failure;
        throw error;
      }
    }
    return { kind: 'written', receipt: { id, revision } };
  }
  return {
    duplicateField: createRecordFieldDuplicator(db, project, layer, access),
    readCaller: layer.readRecordCaller,
    readLastWrittenAt: rows.readLastWrittenAt,
    readOwnedTagId: container => active(container) ? readDocumentRecordTag(db, container) : null,
    subscribe: (container, receive) => subscribeToRecordChanges(db, {project, container, receive, acceptsRecords:access.acceptsRecords}),
    find: rows.find,
    groups: rows.groups,
    count: rows.count,
    locate: rows.locate,
    locateRow: rows.locateRow,
    orderRowIds: rows.orderRowIds,
    readCellSources: db.transaction((containerId: string, ids: readonly string[], fields: readonly string[]) => {
      const sources = new Map<string, Map<string, ReturnType<typeof cellSource.parse>>>();
      if (!ids.length || !fields.length || !active(containerId)) return sources;
      for (const item of sourcesFor.all(JSON.stringify(ids), containerId, JSON.stringify(fields))) {
        const row = sources.get(item.record_id) ?? new Map();
        row.set(item.field_id, cellSource.parse(JSON.parse(item.source_json)));
        sources.set(item.record_id, row);
      }
      return sources;
    }).deferred,
    readWindow: rows.readWindow,
    readRows: db.transaction((container: string, ids: readonly string[], fields: readonly string[]) => {
      if (!ids.length || !active(container)) return [];
      const visible = db.prepare<[string, string], { id: string }>(`SELECT r.id FROM json_each(?) requested
        CROSS JOIN semantic_records r ON r.id=requested.value AND r.container_id=? AND r.deleted_at IS NULL
        ORDER BY requested.key`).all(JSON.stringify(ids), container);
      return projectRecordRows(db, container, visible.map(row => row.id), fields);
    }).deferred,
    ...createRecordBatchWriter(db, project, actual, layer.withRecordDefinitions, apply, revokedFailure),
    revokeClaim: createWorkspaceWriteTransaction(db, (change: ClaimRevocationWrite, onWritten?: OnClaimRevoked) =>
      apply({ ...change, kind: 'set' }, { onWritten })),
    // 行身份、可见性和值来自同一读快照，浏览不参与活动时间的写事务。
    read: db.transaction((id: string) => {
      const row = lookup.get(id);
      if (!row || !active(row.containerId)) return null;
      const { deleted_at, ...identity } = row;
      return {
        ...identity,
        id,
        inTrash: deleted_at !== null,
        values: layer.readObject(project, { kind: 'record', id }).values,
      };
    }).deferred,
    readHistory: db.transaction((id: string, page: { readonly limit: number; readonly before?: number }) => {
      const row = lookup.get(id);
      if (!row || !active(row.containerId)) return { entries: [], nextBefore: null };
      return readRecordHistory(db, project, id, page);
    }).deferred,
    readValuesChangedAt: db.transaction((ids: readonly string[], fieldId?: string, lastActor?: SemanticRecordHistoryActor['kind']) => {
      // 同表成批读取时只核对一次容器归属，不能为每一行再打开一次文档或翻阅历史。
      const rows = db.prepare<[{ ids: string; field: string | null }], { id: string; container: string }>(`
        SELECT r.id, r.container_id AS container FROM json_each($ids) ids
        JOIN semantic_records r ON r.id=ids.value
        WHERE $field IS NULL OR (EXISTS (SELECT 1 FROM semantic_properties WHERE id=$field AND deleted_at IS NULL)
          AND ${recordFieldVisible('r.id', "'record'", '$field')})
      `).all({ ids: JSON.stringify(ids), field: fieldId ?? null });
      const containers = new Set(rows.map(row => row.container));
      const visible = new Set([...containers].filter(active));
      return readRecordValueChanges(db, rows.filter(row => visible.has(row.container)).map(row => row.id), fieldId, lastActor);
    }).deferred,
    readCellSource: db.transaction((id: string, fieldId: string) => {
      const row = lookup.get(id);
      if (!row || !active(row.containerId)) return null;
      const source = sourceFor.get(id, fieldId, fieldId);
      return source ? cellSource.parse(JSON.parse(source.source_json)) : null;
    }).deferred,
    readTargets: db.transaction((id: string, fieldId: string) => {
      const row = lookup.get(id);
      if (!row || row.deleted_at !== null || !active(row.containerId)) return [];
      return layer.readTargets(project,{kind:'record',id},fieldId);
    }).deferred,
    readBacklinks: target =>
      layer
        .readBacklinks(project, target)
        .flatMap(row => (row.kind === 'record' ? [{ id: row.id, fieldId: row.fieldId }] : [])),
  };
}

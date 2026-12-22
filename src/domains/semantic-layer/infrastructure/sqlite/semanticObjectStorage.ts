import { indexRecordValues } from './records/recordUniqueKeys';
import {attributeChangedCells} from './records/recordCellSources';
import { storeReferenceCells } from './records/referenceValues';
import type { SemanticValue } from '@app/schemas/semantic-field-values';
import type Database from 'better-sqlite3';

import { createRunAgentsReader, currentActionActor } from '../../../action-ledger';
import type { SemanticObjectKind } from '../../definitions/semanticLayer';
import type { SemanticChangeActor } from '../../features/schema-changes/definitions/semanticSchemaChanges';

/** 每个对象保留的历史版本数。对象写入和字段改动重写值都按它裁剪。 */
export const KEPT_SEMANTIC_VERSIONS = 50;

/** 对象行的身份列：文档对象记 document_id，对话对象记 conversation_id，便于随所属对象级联删除。 */
export function semanticObjectColumns(kind: SemanticObjectKind, id: string) {
  return [kind, id, kind === 'document' ? id : null, kind === 'conversation' ? id : null, kind === 'record' ? id : null] as const;
}

/** 单个连接的固定写语句随连接回收。整列改型对每行使用同一组 SQL。 */
function prepareVersionStatements(db: Database.Database) {
  return {
    current: db.prepare(`
    INSERT INTO semantic_object_values (object_kind, object_id, document_id, conversation_id, record_id, revision, property_values, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, jsonb(?), ?)
    ON CONFLICT (object_kind, object_id) DO UPDATE SET
      revision = excluded.revision, property_values = excluded.property_values, updated_at = excluded.updated_at
  `),
    snapshot: db.prepare(`
    INSERT INTO semantic_object_versions (object_kind, object_id, document_id, conversation_id, record_id, revision, tag_ids_json, property_values, recorded_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, jsonb(?), ?)
  `),
    claim: db.prepare(`INSERT INTO semantic_record_claim_versions SELECT record_id, ?, claimed_by FROM semantic_record_activity
      WHERE record_id=? AND claimed_by IS NOT NULL`),
    pruneClaim: db.prepare('DELETE FROM semantic_record_claim_versions WHERE record_id=? AND revision<=?'),
    prune: db.prepare('DELETE FROM semantic_object_versions WHERE object_kind = ? AND object_id = ? AND revision <= ?'),
  };
}
const preparedVersions = new WeakMap<Database.Database, ReturnType<typeof prepareVersionStatements>>();

function versionStatements(db: Database.Database) {
  let statements = preparedVersions.get(db);
  if (!statements) {
    statements = prepareVersionStatements(db);
    preparedVersions.set(db, statements);
  }
  return statements;
}

/**
 * 写入对象当前值并留一份版本快照，只保留最近 {@link KEPT_SEMANTIC_VERSIONS} 个版本。
 * 调用方在事务里先算好新版本号和值；标签增删由调用方自己处理。
 */
export function recordSemanticObjectVersion(db: Database.Database, input: {
  readonly kind: SemanticObjectKind;
  readonly id: string;
  readonly revision: number;
  readonly tagIds: readonly string[];
  readonly values: Readonly<Record<string, SemanticValue>>;
  readonly previous?: Readonly<Record<string, SemanticValue>>;
  readonly systemFields?: ReadonlyMap<string, unknown>;
  readonly at: number;
}): void {
  const current = storeReferenceCells(db, input, input.values, input.previous ?? {});
  const columns = semanticObjectColumns(input.kind, input.id);
  const statements = versionStatements(db);
  statements.current.run(...columns, input.revision, JSON.stringify(current), input.at);
  statements.snapshot.run(...columns, input.revision, JSON.stringify(input.tagIds), JSON.stringify(input.values), input.at);
  if (input.kind === 'record') {
    indexRecordValues(db, input.id, input.values);
    if (input.previous) attributeChangedCells(db,input.id,input.previous,input.values,input.at,input.systemFields);
    statements.claim.run(input.revision,input.id);
    statements.pruneClaim.run(input.id,input.revision-KEPT_SEMANTIC_VERSIONS);
  }
  statements.prune
    .run(input.kind, input.id, input.revision - KEPT_SEMANTIC_VERSIONS);
}

/** 页内记录共用一组 SQL。调用方在同一事务写当前值，页中的 id、revision、tags、values 用于保留快照。 */
export function createRecordVersionPageWriter(db: Database.Database) {
  const snapshot =
    db.prepare(`INSERT INTO semantic_object_versions(object_kind,object_id,record_id,revision,tag_ids_json,property_values,recorded_at)
    SELECT 'record',value->>'id',value->>'id',value->>'revision',value->>'tags',jsonb(value->'values'),? FROM json_each(?)`);
  const claim =
    db.prepare(`INSERT INTO semantic_record_claim_versions(record_id,revision,claimed_by) SELECT a.record_id,p.value->>'revision',a.claimed_by
    FROM json_each(?) p CROSS JOIN semantic_record_activity a ON a.record_id=p.value->>'id' WHERE a.claimed_by IS NOT NULL`);
  const prune = (table: string, key: string, condition: string) =>
    db.prepare(`DELETE FROM ${table} WHERE ${condition} (${key},revision) IN (
    SELECT old.${key},old.revision FROM json_each(?) p CROSS JOIN ${table} old ON old.${key}=p.value->>'id'
    WHERE ${condition} old.revision <= (p.value->>'revision')-${KEPT_SEMANTIC_VERSIONS})`);
  const pruneValues = prune('semantic_object_versions', 'object_id', "object_kind='record' AND");
  const pruneClaims = prune('semantic_record_claim_versions', 'record_id', '');
  return (rowsJson: string, at: number, needsPruning: boolean): void => {
    snapshot.run(at, rowsJson);
    claim.run(rowsJson);
    if (needsPruning) {
      pruneValues.run(rowsJson);
      pruneClaims.run(rowsJson);
    }
  };
}

/**
 * 当前写入的操作者。运行、子运行和带运行的外部调用都记到发起它的对话、运行、Agent 与根运行 Agent；
 * 没有登记操作者时算用户。标签/字段的创建者与结构改动记录共用这一份规则。
 */
export function createSemanticActorReader(db: Database.Database): () => SemanticChangeActor {
  const readRunAgents = createRunAgentsReader(db);
  return () => {
    const actor = currentActionActor();
    const run = actor?.kind === 'run' || actor?.kind === 'subrun' ? actor
      : actor?.kind === 'external' ? actor.run : undefined;
    const agents = run ? readRunAgents(run) : { agentId: null, rootAgentId: null };
    return {
      kind: actor?.kind ?? 'user',
      conversationId: run?.conversationId ?? null,
      runId: run?.runId ?? null,
      agentId: agents.agentId,
      rootAgentId: agents.rootAgentId,
    };
  };
}

/** 大列的未来版本按页准备，发布前只有修订变化的对象需要从最新快照重算。 */
export function prepareRetypeVersionWriter(db: Database.Database) {
  const history = (where: string) => db.prepare(`INSERT INTO semantic_object_versions
    (object_kind,object_id,document_id,conversation_id,record_id,revision,tag_ids_json,property_values,recorded_at,retype_token)
    SELECT v.object_kind,v.object_id,v.document_id,v.conversation_id,v.record_id,v.revision+1,
      coalesce(h.tag_ids_json,(SELECT json_group_array(t.tag_id ORDER BY t.created_at,t.tag_id) FROM semantic_object_tags t
        JOIN semantic_tags tag ON tag.id=t.tag_id AND tag.deleted_at IS NULL WHERE t.object_kind=p.kind AND t.object_id=p.id)),
      CASE WHEN p.after IS NULL THEN jsonb_remove(coalesce(h.property_values,v.property_values),@path)
        ELSE jsonb_set(coalesce(h.property_values,v.property_values),@path,jsonb(p.after)) END,@at,@token
    FROM retype_stage.cells p CROSS JOIN semantic_object_values v ON (v.object_kind,v.object_id)=(p.kind,p.id)
    LEFT JOIN semantic_object_versions h ON (h.object_kind,h.object_id,h.revision)=(p.kind,p.id,v.revision)
    WHERE p.apply_cell AND ${where}`);
  return {
    page: history('v.revision=p.revision AND p.seq BETWEEN @first AND @last'),
    edited: history('v.revision<>p.revision'),
  };
}

export function pruneRetypeVersions(db: Database.Database, records: boolean, edited: boolean) {
  if (!edited && !db.prepare('SELECT 1 FROM retype_stage.cells WHERE apply_cell AND revision>=? LIMIT 1').get(KEPT_SEMANTIC_VERSIONS)) return;
  const expired = `FROM retype_stage.cells p CROSS JOIN semantic_object_values v ON (v.object_kind,v.object_id)=(p.kind,p.id)
    WHERE p.apply_cell AND v.revision>${KEPT_SEMANTIC_VERSIONS}`;
  if (!db.prepare(`SELECT 1 ${expired} LIMIT 1`).get()) return;
  db.exec(`DELETE FROM semantic_object_versions WHERE (object_kind,object_id,revision) IN (
    SELECT old.object_kind,old.object_id,old.revision FROM (SELECT p.kind,p.id,v.revision ${expired}) cur
    CROSS JOIN semantic_object_versions old ON (old.object_kind,old.object_id)=(cur.kind,cur.id) AND old.revision<=cur.revision-${KEPT_SEMANTIC_VERSIONS})`);
  if (records) db.exec(`DELETE FROM semantic_record_claim_versions WHERE (record_id,revision) IN (
    SELECT old.record_id,old.revision FROM (SELECT p.id,v.revision ${expired} AND p.kind='record') cur
    CROSS JOIN semantic_record_claim_versions old ON old.record_id=cur.id AND old.revision<=cur.revision-${KEPT_SEMANTIC_VERSIONS})`);
}

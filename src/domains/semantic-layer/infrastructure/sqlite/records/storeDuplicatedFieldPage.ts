import type Database from 'better-sqlite3';
import type { SemanticValue, SemanticValueType } from '@app/schemas/semantic-field-values';
import { KEPT_SEMANTIC_VERSIONS } from '../semanticObjectStorage';
import { recordCaller } from '../../../features/records/functions/recordRequestIdentity';
import { currentActionActor } from '../../../../action-ledger';

interface ChangedRow {
  id: string;
  revision: number;
  tags: string;
  value: SemanticValue;
  values: Readonly<Record<string, SemanticValue>>;
}

/** 批量更新产生的当前值、版本快照和来源与一次普通写入相同。每页一组 SQL，避免反复编译带触发器的写语句。 */
export function createDuplicatedFieldPageWriter(
  db: Database.Database,
  field: string,
  sourceField: string,
  type: SemanticValueType,
  at: number
) {
  // 以本页身份为外层逐个查主键；UPDATE FROM 在无统计信息的新库中会先遍历整个记录表。
  const current = db.prepare(`INSERT INTO semantic_object_values(object_kind,object_id,record_id,revision,property_values,updated_at)
    SELECT 'record',v.object_id,v.record_id,v.revision+1,jsonb_set(v.property_values,@path,CASE WHEN @reference THEN NULL ELSE jsonb(p.value->'value') END),@at
    FROM json_each(@rows) p CROSS JOIN semantic_object_values v ON v.object_kind='record' AND v.object_id=p.value->>'id' WHERE true
    ON CONFLICT(object_kind,object_id) DO UPDATE SET revision=excluded.revision,property_values=excluded.property_values,updated_at=excluded.updated_at`);
  const snapshot =
    db.prepare(`INSERT INTO semantic_object_versions(object_kind,object_id,record_id,revision,tag_ids_json,property_values,recorded_at)
    SELECT 'record',value->>'id',value->>'id',value->>'revision',value->>'tags',jsonb(value->'values'),? FROM json_each(?)`);
  const provenance = db.prepare(
    `INSERT INTO semantic_record_cell_sources(record_id,field_id,source_json) SELECT value->>'id',?,? FROM json_each(?)`
  );
  const claim =
    db.prepare(`INSERT INTO semantic_record_claim_versions(record_id,revision,claimed_by) SELECT a.record_id,p.value->>'revision',a.claimed_by
    FROM json_each(?) p CROSS JOIN semantic_record_activity a ON a.record_id=p.value->>'id' WHERE a.claimed_by IS NOT NULL`);
  const prune = (table: string, key: string, condition: string) =>
    db.prepare(`DELETE FROM ${table} WHERE ${condition} (${key},revision) IN (
    SELECT old.${key},old.revision FROM json_each(?) p CROSS JOIN ${table} old ON old.${key}=p.value->>'id'
    WHERE ${condition} old.revision <= (p.value->>'revision')-${KEPT_SEMANTIC_VERSIONS})`);
  const pruneValues = prune('semantic_object_versions', 'object_id', "object_kind='record' AND");
  const pruneClaims = prune('semantic_record_claim_versions', 'record_id', '');
  const relation = type === 'object_refs',
    assets = type === 'asset_refs';
  const edges =
    relation || assets
      ? db.prepare(`INSERT INTO ${relation ? 'semantic_relations' : 'semantic_asset_refs'}
    (source_kind,source_id,record_id,field_id,ord,${relation ? 'target_kind,target_id' : 'asset_id,selected'})
    SELECT 'record',r.source_id,r.source_id,?,r.ord,${relation ? 'r.target_kind,r.target_id' : 'r.asset_id,r.selected'} FROM json_each(?) p
    CROSS JOIN ${relation ? 'semantic_relations' : 'semantic_asset_refs'} r ON r.source_kind='record' AND r.source_id=p.value->>'id' AND r.field_id=?`)
      : null;
  const source = JSON.stringify({ ...recordCaller(currentActionActor()).source, writtenAt: at });
  return (rows: readonly ChangedRow[]) => {
    const json = JSON.stringify(rows);
    edges?.run(field, json, sourceField);
    current.run({
      at,
      path: '$.' + JSON.stringify(field),
      reference: Number(relation || assets),
      rows: json,
    });
    snapshot.run(at, json);
    provenance.run(field, source, json);
    claim.run(json);
    if (rows.some(row => row.revision > KEPT_SEMANTIC_VERSIONS)) {
      pruneValues.run(json);
      pruneClaims.run(json);
    }
  };
}

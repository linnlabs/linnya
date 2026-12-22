import type Database from 'better-sqlite3';
import type { SemanticValue, SemanticValueType } from '@app/schemas/semantic-field-values';
import { createFieldPageWriter, type FieldPageRow } from './fieldPageWriter';
import { recordCaller } from '../../../features/records/functions/recordRequestIdentity';
import { currentActionActor } from '../../../../action-ledger';

/** 批量更新产生的当前值、版本快照和来源与一次普通写入相同。 */
export function createDuplicatedFieldPageWriter(
  db: Database.Database,
  field: string,
  sourceField: string,
  type: SemanticValueType,
  at: number,
  stamp: Readonly<Record<string, SemanticValue>>
) {
  const provenance = db.prepare(
    `INSERT INTO semantic_record_cell_sources(record_id,field_id,source_json) SELECT value->>'id',?,? FROM json_each(?)`
  );
  const relation = type === 'object_refs',
    assets = type === 'asset_refs';
  const writePage = createFieldPageWriter(db, field, at, { reference: relation || assets, stamp });
  const edges =
    relation || assets
      ? db.prepare(`INSERT INTO ${relation ? 'semantic_relations' : 'semantic_asset_refs'}
    (source_kind,source_id,record_id,field_id,ord,${relation ? 'target_kind,target_id' : 'asset_id,selected'})
    SELECT 'record',r.source_id,r.source_id,?,r.ord,${relation ? 'r.target_kind,r.target_id' : 'r.asset_id,r.selected'} FROM json_each(?) p
    CROSS JOIN ${relation ? 'semantic_relations' : 'semantic_asset_refs'} r ON r.source_kind='record' AND r.source_id=p.value->>'id' AND r.field_id=?`)
      : null;
  const source = JSON.stringify({ ...recordCaller(currentActionActor()).source, writtenAt: at });
  return (rows: readonly FieldPageRow[]) => {
    const json = JSON.stringify(rows);
    edges?.run(field, json, sourceField);
    writePage(rows, json);
    provenance.run(field, source, json);
  };
}

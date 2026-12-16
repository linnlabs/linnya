import { rebuildUniqueField } from './records/recordUniqueKeys';
import type Database from 'better-sqlite3';
import { pruneRetypeVersions } from './semanticObjectStorage';
import { currentActionActor } from '../../../action-ledger';
import { recordCaller } from '../../features/records/functions/recordRequestIdentity';
import { retypePageRanges } from './retypeStage';
import { publishRetypeReferenceEdges } from './records/referenceValues';
/** 计划只携带目标字段。提交时从对象的最新版本合成当前值和历史快照，保留其他列的编辑。 */
export function publishRetypeValues(
  db: Database.Database,
  field: string,
  at: number,
  edited: boolean
) {
  const path = '$.' + JSON.stringify(field);
  publishRetypeReferenceEdges(db, field);
  const transformed = (
    values: string
  ) => `CASE WHEN p.after IS NULL THEN jsonb_remove(${values},@path)
    WHEN p.reference AND json_extract(p.after,'$.kind') IN ('relation','assets') THEN jsonb_set(${values},@path,NULL)
    ELSE jsonb_set(${values},@path,jsonb(p.after)) END`;
  // UPDATE FROM 会先物化待更新的对象。分段限制中间结果，所有段仍在同一发布事务。
  const write =
    db.prepare(`UPDATE semantic_object_values AS v SET revision=v.revision+1,updated_at=@at,
    property_values=${transformed('v.property_values')} FROM retype_stage.cells p
    WHERE (v.object_kind,v.object_id)=(p.kind,p.id) AND p.apply_cell AND p.seq BETWEEN @first AND @last`);
  for (const range of retypePageRanges(db)) write.run({ ...range, at, path });
  const records = db
    .prepare("SELECT 1 FROM retype_stage.cells WHERE kind='record' AND apply_cell LIMIT 1")
    .get();
  if (records) {
    // 定义版本已令排序窗口整体失效；无需为同一批次逐行写 changed_revision 和重复通知。
    db.exec(`UPDATE semantic_record_containers SET data_revision=data_revision+1 WHERE id IN (
      SELECT r.container_id FROM retype_stage.cells p CROSS JOIN semantic_records r ON r.id=p.id WHERE p.kind='record' AND p.apply_cell)`);
    const source = { ...recordCaller(currentActionActor()).source, writtenAt: at };
    db.prepare(
      `INSERT INTO semantic_record_cell_sources(record_id,field_id,source_json)
      SELECT id,?,? FROM retype_stage.cells WHERE kind='record' AND apply_cell AND before IS NOT after
      ON CONFLICT(record_id,field_id) DO UPDATE SET source_json=excluded.source_json`
    ).run(field, JSON.stringify(source));
    db.prepare(
      `INSERT INTO semantic_record_claim_versions SELECT a.record_id,v.revision,a.claimed_by
      FROM semantic_record_activity a JOIN retype_stage.cells p ON p.kind='record' AND p.id=a.record_id AND p.apply_cell
      JOIN semantic_object_values v ON v.object_kind='record' AND v.object_id=p.id WHERE a.claimed_by IS NOT NULL`
    ).run();
  }
  rebuildUniqueField(db, field);
  pruneRetypeVersions(db, Boolean(records), edited);
}

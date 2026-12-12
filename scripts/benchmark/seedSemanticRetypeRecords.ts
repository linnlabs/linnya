import type Database from 'better-sqlite3';

/** 含原始快照的报价记录，九成文本可转数字，一成需要在撤回时恢复。 */
export function seedSemanticRetypeRecords(
  db: Database.Database,
  container: string,
  tagId: string,
  fieldId: string,
  first: number,
  last: number
) {
  db.transaction(() => {
    db.prepare(
      `WITH RECURSIVE n(i) AS (SELECT CAST(? AS INTEGER) UNION ALL SELECT i+1 FROM n WHERE i<?)
        INSERT INTO semantic_records(id,container_id,position_key) SELECT 'r'||i,?,'k'||i FROM n`
    ).run(first, last, container);
    const slice = 'FROM semantic_records WHERE CAST(substr(id,2) AS INTEGER)>=?';
    db.prepare(
      `INSERT INTO semantic_object_tags(object_kind,object_id,record_id,tag_id,created_at)
        SELECT 'record',id,id,?,1 ${slice}`
    ).run(tagId, first);
    db.prepare(
      `INSERT INTO semantic_object_values(object_kind,object_id,record_id,revision,property_values,updated_at)
        SELECT 'record',id,id,1,jsonb_object(?,CASE WHEN substr(id,-1)='0' THEN '面议' ELSE '1200' END),1 ${slice}`
    ).run(fieldId, first);
    db.prepare(
      `INSERT INTO semantic_object_versions(object_kind,object_id,record_id,revision,tag_ids_json,property_values,recorded_at)
        SELECT 'record',object_id,record_id,1,json_array(?),property_values,1 FROM semantic_object_values
        WHERE object_kind='record' AND CAST(substr(object_id,2) AS INTEGER)>=?`
    ).run(tagId, first);
  }).immediate();
}

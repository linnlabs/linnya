import type Database from 'better-sqlite3';

type Identity = { id: string };
/** 对象外键清掉后仍需知道本次批准的身份，以便重试时只裁剪对应的工作区结构变更差量。 */
export function rememberPurgeHistory(
  db: Database.Database,
  project: string,
  operation: string,
  nodes: readonly Identity[],
  records: readonly Identity[]
) {
  const save = db.prepare(
    'INSERT INTO semantic_purge_history_objects(operation,project_id,kind,id) SELECT ?,?,?,value FROM json_each(?)'
  );
  save.run(operation, project, 'document', JSON.stringify(nodes.map(n => n.id)));
  save.run(operation, project, 'record', JSON.stringify(records.map(r => r.id)));
}

export function purgeSchemaChangeHistoryBatch(
  db: Database.Database,
  operation: string,
  after: string
) {
  const changes = db
    .prepare<[string], { id: string; kind: string }>(
      `SELECT id,kind FROM semantic_schema_changes WHERE id>? AND
    kind IN ('merge_tags','delete_tag','change_property_type','update_options') ORDER BY id LIMIT 10`
    )
    .all(after);
  const member = `EXISTS (SELECT 1 FROM semantic_purge_history_objects p WHERE p.operation=@operation
    AND p.kind=e.value->>'$.kind' AND p.id=e.value->>'$.id')`;
  // 只写真正含有本次来源的数组。保留原顺序、标签默认值、共享定义及同批其他对象的撤回能力。
  const prune = db.prepare(`UPDATE semantic_schema_changes SET undo_json=json_set(undo_json,@path,(
    SELECT json_group_array(json(e.value) ORDER BY e.key) FROM json_each(undo_json,@path) e WHERE NOT ${member}))
    WHERE id=@id AND EXISTS (SELECT 1 FROM json_each(undo_json,@path) e WHERE ${member})`);
  for (const { id, kind } of changes) {
    const paths =
      kind === 'merge_tags' || kind === 'delete_tag'
        ? ['$.objects']
        : ['$.values', '$.reverted.values'];
    for (const path of paths) prune.run({ id, path, operation });
  }
  return changes.length === 10 ? changes[changes.length - 1].id : null;
}
export function forgetPurgeHistory(db: Database.Database, operation: string) {
  db.prepare('DELETE FROM semantic_purge_history_objects WHERE operation=?').run(operation);
}

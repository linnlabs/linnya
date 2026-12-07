import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { SqliteSemanticLayer } from '../createSqliteSemanticLayer';

export function readDocumentRecordTag(db: Database.Database, containerId: string): string | null {
  return (
    db
      .prepare<
        [string],
        { tag_id: string }
      >('SELECT tag_id FROM semantic_record_container_tags WHERE container_id=?')
      .get(containerId)?.tag_id ?? null
  );
}

/** 节点 owner 在创建事务内调用。成员和默认值属于标签，字段与选项身份属于工作区。 */
export function createDocumentRecordTag(
  db: Database.Database,
  layer: SqliteSemanticLayer,
  id: string,
  sourceId?: string
) {
  // 标签名称在整个工作区可见，不能从名称反推出所属项目的文档身份。
  const tag = layer.defineTag({ name: `记录 ${randomUUID()}`, allowSimilar: true });
  db.prepare('INSERT INTO semantic_record_container_tags(container_id,tag_id) VALUES (?,?)').run(
    id,
    tag.id
  );
  const from = sourceId && readDocumentRecordTag(db, sourceId);
  if (!from) return;
  db.prepare(
    `INSERT INTO semantic_tag_fields(tag_id,property_id,position,default_json)
    SELECT ?,property_id,position,default_json FROM semantic_tag_fields WHERE tag_id=?`
  ).run(tag.id, from);
  db.prepare(
    `INSERT INTO semantic_role_bindings(tag_id,namespace,role,field_id)
    SELECT ?,namespace,role,field_id FROM semantic_role_bindings WHERE tag_id=?`
  ).run(tag.id, from);
}

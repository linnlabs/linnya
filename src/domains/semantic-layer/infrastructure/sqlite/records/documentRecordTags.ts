import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { SqliteSemanticLayer } from '../createSqliteSemanticLayer';

/** 文档的主标签和随文档复制的布局标签都由文档生命周期管理。 */
export function isDocumentRecordTag(db: Database.Database, tagId: string): boolean {
  return !!db.prepare(`SELECT 1 FROM semantic_record_container_tags WHERE tag_id=@tagId
    UNION ALL SELECT 1 FROM semantic_record_layout_copies WHERE tag_id=@tagId LIMIT 1`).get({ tagId });
}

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

/** 节点 owner 在创建事务内调用。返回新标签供同一事务里的字段与行复制使用。 */
export function createDocumentRecordTag(
  db: Database.Database,
  layer: SqliteSemanticLayer,
  id: string
) {
  // 标签名称在整个工作区可见，不能从名称反推出所属项目的文档身份。
  const tag = layer.defineTag({ name: `记录 ${randomUUID()}`, allowSimilar: true });
  db.prepare('INSERT INTO semantic_record_container_tags(container_id,tag_id) VALUES (?,?)').run(
    id,
    tag.id
  );
  return tag.id;
}

export function resolveDocumentRecordLayout(
  db: Database.Database,
  id: string,
  layout: readonly string[]
) {
  if (!layout.length) return layout;
  const rows = db
    .prepare<
      [string],
      { layout_id: string; tag_id: string }
    >('SELECT layout_id,tag_id FROM semantic_record_layout_copies WHERE container_id=?')
    .all(id);
  const copies = new Map(rows.map(row => [row.layout_id, row.tag_id]));
  return layout.map(tag => copies.get(tag) ?? tag);
}

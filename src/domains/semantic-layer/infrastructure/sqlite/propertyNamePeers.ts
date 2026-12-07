import type Database from 'better-sqlite3';

/** 普通名称继续占工作区唯一键。复制列用保留前缀和稳定 ID 占键，显示名只在同标签的成员间查重。 */
export function propertyNamePeers(
  db: Database.Database,
  fieldId: string | null,
  tagId: string | null,
  localName: boolean
) {
  return db
    .prepare<
      { fieldId: string | null; tagId: string | null; local: number },
      { id: string; name: string }
    >(
      `
    SELECT p.id,p.name FROM semantic_properties p WHERE p.deleted_at IS NULL AND p.id IS NOT @fieldId AND (
      (@local=0 AND p.name_key NOT GLOB '@*') OR EXISTS (
        SELECT 1 FROM semantic_tag_fields sibling WHERE sibling.property_id=p.id AND
          (sibling.tag_id=@tagId OR sibling.tag_id IN (SELECT tag_id FROM semantic_tag_fields WHERE property_id=@fieldId))))
  `
    )
    .all({ fieldId, tagId, local: Number(localName) });
}

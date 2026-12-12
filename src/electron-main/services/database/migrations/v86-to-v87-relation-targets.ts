import type Database from 'better-sqlite3';
import { documentRecordReleaseTriggers } from '../../../../domains/semantic-layer/infrastructure/sqlite/records/documentRecordTagTables';

export function migrateV86ToV87RelationTargets(db: Database.Database) {
  // 旧改型凭据没有保存目标标签；先把可追溯的原绑定补入凭据，再清理当前失效的绑定。
  db.exec(`UPDATE semantic_schema_changes SET undo_json=json_set(undo_json,'$.from.targetTagId',
    (SELECT target_tag_id FROM semantic_field_metadata WHERE field_id=json_extract(undo_json,'$.propertyId')))
    WHERE kind='change_property_type' AND json_extract(undo_json,'$.from.valueType')='object_refs'
      AND json_type(undo_json,'$.from.targetTagId') IS NULL
      AND EXISTS(SELECT 1 FROM semantic_field_metadata WHERE field_id=json_extract(undo_json,'$.propertyId') AND target_tag_id IS NOT NULL);
    UPDATE semantic_field_metadata SET target_tag_id=NULL WHERE target_tag_id IS NOT NULL
      AND field_id IN (SELECT id FROM semantic_properties WHERE value_type<>'object_refs');
    DROP TRIGGER IF EXISTS semantic_release_container_tag;
    DROP TRIGGER IF EXISTS semantic_release_layout_tag;`);
  for (const trigger of documentRecordReleaseTriggers) db.exec(trigger);
}

import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { copyRecordValue, type SemanticValue } from '@app/schemas/semantic-field-values';
import { createSqliteActionLedger, currentActionActor } from '../../../../action-ledger';
import type { SqliteSemanticLayer } from '../createSqliteSemanticLayer';
import { createSemanticActorReader, recordSemanticObjectVersion } from '../semanticObjectStorage';
import { readGeneratedFields } from './recordGeneratedFields';
import { stampValues } from './recordSystemFields';
import { projectRecordRows } from './recordProjection';

interface RecordCopy {
  source: string;
  destination: string;
  project: string;
  type: string;
  sourceTag: string | null;
  tag: string;
  layout: readonly string[];
}

/** 属于同一文档的多个标签可能共用字段。每个源字段只创建一次，各标签分别复制顺序和默认值。 */
function copyDefinitions(
  db: Database.Database,
  layer: SqliteSemanticLayer,
  copy: RecordCopy,
  rows: ReadonlyMap<string, string>
) {
  const tags = new Map<string, string>();
  if (copy.sourceTag) tags.set(copy.sourceTag, copy.tag);
  const used = db
    .prepare<[string], { tag_id: string }>(
      `SELECT DISTINCT t.tag_id FROM semantic_records r
    JOIN semantic_object_tags t ON t.object_kind='record' AND t.object_id=r.id JOIN semantic_tags d ON d.id=t.tag_id AND d.deleted_at IS NULL
    WHERE r.container_id=? AND r.deleted_at IS NULL`
    )
    .all(copy.source);
  const layouts = db
    .prepare<
      [string],
      { layout_id: string; tag_id: string }
    >('SELECT layout_id,tag_id FROM semantic_record_layout_copies WHERE container_id=?')
    .all(copy.source);
  const effective = new Map(layouts.map(row => [row.layout_id, row.tag_id]));
  const insertLayout = db.prepare(
    'INSERT INTO semantic_record_layout_copies(container_id,layout_id,tag_id) VALUES(?,?,?)'
  );
  const definitions = new Map(layer.listTags().map(t => [t.id, t]));
  for (const tag of [
    ...copy.layout.map(id => effective.get(id) ?? id),
    ...used.map(row => row.tag_id),
  ]) {
    if (tags.has(tag) || !definitions.has(tag)) continue;
    const local = layer.defineTag({ name: `记录 ${randomUUID()}`, allowSimilar: true }).id;
    tags.set(tag, local);
  }
  // 布局可能仍写着最初的标签，也可能已经改成上一份副本的标签。只记仍有用的布局入口。
  const aliases = new Map<string, string>();
  for (const [source, local] of tags) {
    const inherited = layouts.filter(row => row.tag_id === source);
    if (!inherited.length || copy.layout.includes(source)) aliases.set(source, local);
    for (const row of inherited) aliases.set(row.layout_id, local);
  }
  if (!copy.sourceTag) aliases.set(copy.tag, copy.tag);
  for (const [layout, local] of aliases) insertLayout.run(copy.destination, layout, local);
  const localTags = JSON.stringify(
    Object.fromEntries(
      [...tags].filter(([id]) => id === copy.sourceTag || layouts.some(row => row.tag_id === id))
    )
  );
  const assets = new Set<string>();
  const fields = new Map<string, string>();
  const property =
    db.prepare(`INSERT INTO semantic_properties(id,name,name_key,value_type,options_json,owner_plugin_id,created_at)
    SELECT @id,name,'@'||@id,value_type,options_json,owner_plugin_id,created_at FROM semantic_properties WHERE id=@source`);
  const metadata =
    db.prepare(`INSERT INTO semantic_field_metadata(field_id,creator_json,target_tag_id)
    SELECT @id,creator_json,COALESCE((SELECT value FROM json_each(@localTags) WHERE key=target_tag_id),target_tag_id) FROM semantic_field_metadata WHERE field_id=@field`);
  const options = db.prepare(`INSERT INTO semantic_option_creators(field_id,option_id,creator_json)
    SELECT ?,option_id,creator_json FROM semantic_option_creators WHERE field_id=?`);
  const sequence = db.prepare(`INSERT INTO semantic_record_sequences(field_id,container_id,last_number)
    SELECT ?,?,last_number FROM semantic_record_sequences WHERE field_id=? AND container_id=?`);
  const system = db.prepare(`INSERT INTO semantic_record_system_fields(field_id,container_id,kind)
    SELECT ?,?,kind FROM semantic_record_system_fields WHERE field_id=? AND container_id=?`);
  const unique = db.prepare(`INSERT INTO semantic_record_unique_rules(container_id,field_id,ignore_case)
    SELECT ?,?,ignore_case FROM semantic_record_unique_rules WHERE container_id=? AND field_id=?`);
  const member = db.prepare(
    'INSERT INTO semantic_tag_fields(tag_id,property_id,position,default_json) VALUES(?,?,?,?)'
  );
  const binding = db.prepare(
    'INSERT INTO semantic_role_bindings(tag_id,namespace,role,field_id) VALUES(?,?,?,?)'
  );
  for (const [from, to] of tags) {
    for (const [index, field] of (definitions.get(from)?.fields ?? []).entries()) {
      let id = fields.get(field.propertyId);
      if (!id) {
        id = randomUUID();
        fields.set(field.propertyId, id);
        property.run({ id, source: field.propertyId });
        metadata.run({ id, localTags, field: field.propertyId });
        options.run(id, field.propertyId);
        sequence.run(id, copy.destination, field.propertyId, copy.source);
        system.run(id, copy.destination, field.propertyId, copy.source);
        // 先复制约束，再由新记录按副本身份占用键。空容器也保留约束。
        unique.run(copy.destination, id, copy.source, field.propertyId);
      }
      const value = field.defaultValue;
      collectAssets(value, assets);
      member.run(
        to,
        id,
        index,
        value === undefined
          ? null
          : JSON.stringify(copyRecordValue(value, copy.source, copy.destination, rows))
      );
    }
    for (const role of layer.listBindings(from))
      binding.run(to, role.namespace, role.role, fields.get(role.fieldId));
  }
  return { fields, tags, assets };
}

function collectAssets(value: SemanticValue | undefined, assets: Set<string>) {
  if (typeof value === 'object' && 'kind' in value && value.kind === 'assets')
    for (const id of value.assetIds) assets.add(id);
}

/** 节点创建事务拥有完整快照。先分配所有行身份，再逐页读值，向前引用和环都能在第一版正确写入。 */
export function copyDocumentRecords(
  db: Database.Database,
  layer: SqliteSemanticLayer,
  copy: RecordCopy
) {
  const originals = db
    .prepare<[string], { id: string; position_key: string }>(
      `SELECT id,position_key FROM semantic_records
    WHERE container_id=? AND deleted_at IS NULL ORDER BY position_key,id`
    )
    .all(copy.source);
  // 相同位置键的原行按 ID 兜底。已排序的新 ID 按原次序分配，位置键可原样保留。
  const fresh = originals.map(() => randomUUID()).sort();
  const ids = new Map(originals.map((row, index) => [row.id, fresh[index]]));
  const { fields, tags, assets } = copyDefinitions(db, layer, copy, ids);
  if (!originals.length) return { fieldIds: Object.fromEntries(fields), assetIds: [...assets] };
  db.prepare('INSERT INTO semantic_record_containers(id) VALUES(?)').run(copy.destination);
  const insert = db.prepare(
    'INSERT INTO semantic_records(id,container_id,position_key) VALUES(?,?,?)'
  );
  originals.forEach((row, index) => insert.run(fresh[index], copy.destination, row.position_key));
  if (originals.some(row => row.position_key.length > 64))
    db.prepare('INSERT INTO semantic_record_position_jobs VALUES(?)').run(copy.destination);
  const tagRows = db.prepare<
    [string],
    { id: string; tag: string }
  >(`SELECT t.object_id AS id,t.tag_id AS tag FROM json_each(?) page
    CROSS JOIN semantic_object_tags t ON t.object_kind='record' AND t.object_id=page.value ORDER BY page.key,t.created_at,t.tag_id`);
  const sources = db.prepare<
    [string],
    { id: string; field: string; source: string }
  >(`SELECT s.record_id AS id,s.field_id AS field,s.source_json AS source FROM json_each(?) page
    CROSS JOIN semantic_record_cell_sources s ON s.record_id=page.value`);
  const tag = db.prepare(
    `INSERT INTO semantic_object_tags(object_kind,object_id,record_id,tag_id,created_at) VALUES('record',?,?,?,?)`
  );
  const cell = db.prepare(
    'INSERT INTO semantic_record_cell_sources(record_id,field_id,source_json) VALUES(?,?,?)'
  );
  const ledger = createSqliteActionLedger(db);
  const actor = currentActionActor() ?? { kind: 'user' };
  const at = Date.now();
  const selected = [...fields.keys()];
  // 副本的行是新建的：时间和执行者按这次复制重新写，编号沿用原号码。系统列都不带来源、不算改过的格。
  const systemFields = readGeneratedFields(db, copy.destination);
  const stamp = stampValues(systemFields, { at, by: createSemanticActorReader(db)() }, true);
  for (let offset = 0; offset < originals.length; offset += 200) {
    const page = originals.slice(offset, offset + 200).map(row => row.id);
    const json = JSON.stringify(page);
    const rowTags = new Map<string, string[]>();
    for (const row of tagRows.all(json)) {
      const to = tags.get(row.tag);
      if (!to) continue;
      const list = rowTags.get(row.id) ?? [];
      list.push(to);
      rowTags.set(row.id, list);
    }
    for (const row of projectRecordRows(db, copy.source, page, selected)) {
      const id = ids.get(row.id);
      if (!id) throw new Error('复制页中出现来源容器以外的行');
      const values: Record<string, SemanticValue> = {};
      for (const [key, value] of Object.entries(row.values)) {
        const field = fields.get(key);
        collectAssets(value, assets);
        if (field) values[field] = copyRecordValue(value, copy.source, copy.destination, ids);
      }
      Object.assign(values, stamp);
      const tagIds = rowTags.get(row.id) ?? [];
      if (!copy.sourceTag) tagIds.unshift(copy.tag);
      tagIds.forEach((fieldTag, i) => tag.run(id, id, fieldTag, at + i));
      recordSemanticObjectVersion(db, { kind: 'record', id, revision: 1, tagIds, values, at });
      ledger.recordRecordAction(actor, {
        action: 'create',
        part: 'properties',
        projectId: copy.project,
        documentId: copy.destination,
        documentType: copy.type,
        recordId: id,
        fieldIds: Object.keys(values).filter(id => !systemFields.has(id)),
        beforeRef: '0',
        afterRef: '1',
      });
    }
    for (const source of sources.all(json)) {
      const field = fields.get(source.field);
      if (field && !systemFields.has(field)) cell.run(ids.get(source.id), field, source.source);
    }
  }
  return { fieldIds: Object.fromEntries(fields), assetIds: [...assets] };
}

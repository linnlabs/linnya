import type Database from 'better-sqlite3';
import type { SemanticGeneratedKind, SemanticValue } from '@app/schemas/semantic-field-values';
import { SemanticLayerError } from '../../../definitions/semanticLayer';
import { readSemanticValueRows } from './referenceValues';
import { createFieldPageWriter } from './fieldPageWriter';

type GeneratedFields = ReadonlyMap<string, SemanticGeneratedKind>;
type Row = { field_id: string; kind: SemanticGeneratedKind };
const lookups = new WeakMap<Database.Database, Database.Statement<[string, string], Row>>();

/** 容器里全部系统列，含软删除的。每次改行都要读，语句随连接只编译一次。 */
export function readGeneratedFields(db: Database.Database, container: string): GeneratedFields {
  let lookup = lookups.get(db);
  if (!lookup) {
    lookup =
      db.prepare(`SELECT field_id,'sequence' AS kind FROM semantic_record_sequences WHERE container_id=?
      UNION ALL SELECT field_id,kind FROM semantic_record_system_fields WHERE container_id=?`);
    lookups.set(db, lookup);
  }
  return new Map(lookup.all(container, container).map(row => [row.field_id, row.kind]));
}

export function requireRecordContainer(db: Database.Database, tagId: string): string {
  const owner = db
    .prepare<
      [string],
      { container_id: string }
    >('SELECT container_id FROM semantic_record_container_tags WHERE tag_id=?')
    .get(tagId);
  if (!owner) throw new SemanticLayerError('invalid_definition', '系统列需要容器的专属标签');
  return owner.container_id;
}

/**
 * 建系统列时给已有的行补值，分页读写、同一事务。每行推进一个版本并留快照，
 * 但不记来源也不入账：补值不是谁改了内容。
 */
export function backfillGeneratedField(
  db: Database.Database,
  fieldId: string,
  ids: readonly string[],
  at: number,
  valuesFor: (page: readonly string[], offset: number) => ReadonlyMap<string, SemanticValue>
) {
  const read = db.prepare<
    [string],
    { id: string; revision: number; tags: string; property_values: string }
  >(`
    SELECT v.object_id AS id,v.revision,json(v.property_values) AS property_values,
      (SELECT json_group_array(tag_id ORDER BY created_at,tag_id) FROM semantic_object_tags
        WHERE object_kind='record' AND object_id=v.object_id) AS tags
    FROM json_each(?) p CROSS JOIN semantic_object_values v ON v.object_kind='record' AND v.object_id=p.value ORDER BY p.key
  `);
  const write = createFieldPageWriter(db, fieldId, at, { generated: true });
  for (let offset = 0; offset < ids.length; offset += 500) {
    const page = ids.slice(offset, offset + 500);
    const generated = valuesFor(page, offset);
    write(
      readSemanticValueRows(db, 'record', read.all(JSON.stringify(page))).map(({ row, values }) => {
        const value = generated.get(row.id);
        if (value === undefined) throw new Error('补值页中出现未请求的记录');
        const { id, revision, tags } = row;
        return { id, revision: revision + 1, tags, value, values: { ...values, [fieldId]: value } };
      })
    );
  }
}

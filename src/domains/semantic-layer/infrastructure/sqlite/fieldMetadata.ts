import type { SemanticPropertyDefinition } from '../../definitions/semanticLayer';
import type Database from 'better-sqlite3';
import {
  validateRoleBindings,
  type SemanticCreator,
  type SemanticGeneratedKind,
  type SemanticSelectOption,
} from '@app/schemas/semantic-field-values';

/** 创建者跟稳定 ID 走。选项删掉后保留来历，整批撤回时仍能读到原来的创建者。 */
export function registerOptionCreators(
  db: Database.Database,
  id: string,
  before: readonly SemanticSelectOption[],
  after: readonly SemanticSelectOption[],
  who: SemanticCreator
) {
  const known = new Set(before.map(item => item.id));
  const { kind, conversationId, agentId, rootAgentId } = who;
  for (const option of after)
    if (!known.has(option.id))
      db.prepare(
        `INSERT OR IGNORE INTO semantic_option_creators
    (field_id,option_id,creator_json) VALUES (?,?,?)`
      ).run(id, option.id, JSON.stringify({ kind, conversationId, agentId, rootAgentId }));
}

export function fieldMetadata(db: Database.Database) {
  const creators = new Map<string, Map<string, SemanticCreator>>();
  for (const row of db
    .prepare<
      [],
      { field_id: string; option_id: string; creator_json: string }
    >('SELECT * FROM semantic_option_creators')
    .all()) {
    const options = creators.get(row.field_id) ?? new Map<string, SemanticCreator>();
    options.set(row.option_id, JSON.parse(row.creator_json));
    creators.set(row.field_id, options);
  }
  const metadata = new Map(
    db
      .prepare<[], { field_id: string; creator_json: string; target_tag_id: string | null; generated: SemanticGeneratedKind | null }>(
        `SELECT m.*,CASE WHEN s.field_id IS NULL THEN y.kind ELSE 'sequence' END AS generated FROM semantic_field_metadata m
          LEFT JOIN semantic_record_sequences s ON s.field_id=m.field_id LEFT JOIN semantic_record_system_fields y ON y.field_id=m.field_id`
      )
      .all()
      .map(row => [row.field_id, row])
  );
  return (property: SemanticPropertyDefinition): SemanticPropertyDefinition => {
    const row = metadata.get(property.id);
    const byId = creators.get(property.id);
    const options = property.options.flatMap(option => {
      const by = byId?.get(option.id);
      return by ? [[option.id, by] as const] : [];
    });
    return {
      ...property,
      ...(row?.generated ? { generated: row.generated } : {}),
      ...(row ? { createdBy: JSON.parse(row.creator_json) } : {}),
      ...(property.valueType === 'object_refs' && row?.target_tag_id
        ? { targetTagId: row.target_tag_id }
        : {}),
      ...(options.length ? { optionCreators: Object.fromEntries(options) } : {}),
    };
  };
}

export function createRoleBindings(db: Database.Database) {
  const list = db.prepare<
    [string],
    { namespace: string; role: string; fieldId: string }
  >(`SELECT b.namespace,b.role,b.field_id AS fieldId
    FROM semantic_role_bindings b JOIN semantic_tag_fields f ON f.tag_id=b.tag_id AND f.property_id=b.field_id
    JOIN semantic_properties p ON p.id=f.property_id AND p.deleted_at IS NULL WHERE b.tag_id=?`);
  return {
    list: (tagId: string) => list.all(tagId),
    set(
      tagId: string,
      namespace: string,
      roles: Readonly<Record<string, string>>,
      fields: ReadonlySet<string>
    ) {
      validateRoleBindings(namespace, roles, fields);
      db.prepare('DELETE FROM semantic_role_bindings WHERE tag_id=? AND namespace=?').run(
        tagId,
        namespace
      );
      for (const [role, id] of Object.entries(roles))
        db.prepare('INSERT INTO semantic_role_bindings VALUES (?,?,?,?)').run(
          tagId,
          namespace,
          role,
          id
        );
    },
    detach(tagId: string, fields: ReadonlySet<string>) {
      const removed = db
        .prepare<[string], { namespace: string; role: string; fieldId: string }>(
          'SELECT namespace,role,field_id AS fieldId FROM semantic_role_bindings WHERE tag_id=?'
        )
        .all(tagId)
        .filter(binding => !fields.has(binding.fieldId));
      for (const { namespace, role } of removed)
        db.prepare(
          'DELETE FROM semantic_role_bindings WHERE tag_id=? AND namespace=? AND role=?'
        ).run(tagId, namespace, role);
      return removed;
    },
  };
}

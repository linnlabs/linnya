import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  collectRelationGroups,
  relationGroupIdentity,
  invalidRecordQuery,
  type SemanticTarget,
  type SemanticRecordGroupKey,
  type RelationGroupMember,
} from '@app/schemas/semantic-field-values';
import type { RecordContainerAccess } from '../../../features/records/definitions/recordStorage';
import { createRecordReferences } from './recordReferences';
import { recordFieldVisible } from './fieldOrder';
import type { Predicate } from './recordPredicates';

type Selection = { from: string; params: Predicate['params'] };
export function createRecordRelationGroups(
  db: Database.Database,
  project: string,
  access: RecordContainerAccess
) {
  const references = createRecordReferences(db, access.documents, access.acceptsRecords);
  const metadata = db.prepare<[string], { tag: string | null }>(
    'SELECT target_tag_id AS tag FROM semantic_field_metadata WHERE field_id=?'
  );
  function visibility(field: string) {
    const tag = metadata.get(field)?.tag;
    return (target: SemanticTarget) => references.state(project, target, tag) === 'active';
  }
  // 从已筛选的来源出发，仅联接该字段的有序边；空格和不可见来源字段都属于空组。
  function* members(selection: Selection, field: string): Iterable<RelationGroupMember> {
    const rows = db
      .prepare<
        unknown[],
        { source: string; kind: SemanticTarget['kind'] | null; id: string | null }
      >(
        `WITH selected AS (SELECT r.id ${selection.from})
      SELECT r.id AS source,e.target_kind AS kind,e.target_id AS id FROM selected r LEFT JOIN semantic_relations e
      ON e.source_kind='record' AND e.source_id=r.id AND e.field_id=? AND ${recordFieldVisible('r.id')}`
      )
      .iterate(...selection.params, field, field);
    for (const { source, kind, id } of rows)
      yield { source, target: kind && id !== null ? { kind, id } : null };
  }
  const display = db.prepare<
    [string, string | null, string | null],
    { label: string }
  >(`SELECT v.property_values ->> ('$.' || json_quote(p.id)) AS label
    FROM semantic_object_values v JOIN semantic_object_tags ot ON ot.object_kind='record' AND ot.object_id=v.record_id
    JOIN semantic_tags t ON t.id=ot.tag_id AND t.deleted_at IS NULL JOIN semantic_tag_fields f ON f.tag_id=t.id
    JOIN semantic_properties p ON p.id=f.property_id AND p.deleted_at IS NULL AND p.value_type IN ('text','url')
    WHERE v.record_id=? AND (? IS NULL OR p.id=?) AND typeof(label)='text' AND length(label)>0
    ORDER BY ot.created_at,t.id,f.position,p.id LIMIT 1`);
  return {
    groups(selection: Selection, field: string, displayField?: string) {
      return collectRelationGroups(members(selection, field), visibility(field), target =>
        target.kind === 'document'
          ? (access.documents.read(target.id)?.name ?? null)
          : (display.get(target.id, displayField ?? null, displayField ?? null)?.label ?? null)
      );
    },
    filter(container: string, field: string, key: SemanticRecordGroupKey): Predicate {
      const visible = recordFieldVisible('r.id');
      const edge =
        "FROM semantic_relations e WHERE e.source_kind='record' AND e.source_id=r.id AND e.field_id=?";
      if (key === null)
        return { sql: `NOT (${visible} AND EXISTS (SELECT 1 ${edge}))`, params: [field, field] };
      if (typeof key !== 'object') return invalidRecordQuery('关系分组需要目标身份');
      const active = visibility(field);
      if (key.kind !== 'unavailable')
        return active(key)
          ? {
              sql: `(${visible} AND r.id IN (SELECT source_id FROM semantic_relations WHERE source_kind='record' AND field_id=? AND target_kind=? AND target_id=?))`,
              params: [field, field, key.kind, key.id],
            }
          : { sql: '0', params: [] };
      const classified = new Map<string, boolean>();
      const ids = new Set<string>();
      for (const { source, target } of members(
        {
          from: 'FROM semantic_records r WHERE r.container_id=? AND r.deleted_at IS NULL',
          params: [container],
        },
        field
      )) {
        if (!target) continue;
        const identity = relationGroupIdentity(target);
        let available = classified.get(identity);
        if (available === undefined) {
          available = active(target);
          classified.set(identity, available);
        }
        if (!available) ids.add(source);
      }
      // 目标可能在另一个容器被回收。来源水位此时不变，游标还需绑定实际组成员。
      const membersJson = JSON.stringify([...ids].sort());
      return {
        sql: 'r.id IN (SELECT value FROM json_each(?))',
        params: [membersJson],
        membership: createHash('sha256').update(membersJson).digest('hex'),
      };
    },
  };
}

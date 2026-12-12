import { readReferenceCells } from './referenceValues';
import { StructuredSemanticValueSchema } from '@app/schemas/semantic-field-values';
import type Database from 'better-sqlite3';
import type { SemanticRecord } from '@linnya/plugin-host-contract/backend/semanticRecords';
import type { SemanticValue } from '../../../definitions/semanticLayer';

function isValue(value: unknown): value is SemanticValue {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
    || (Array.isArray(value) && value.every(item => typeof item === 'string')) || StructuredSemanticValueSchema.safeParse(value).success;
}

/** 先按窗口身份查元数据与标签。共享同一标签的行复用同一组可见字段，避免逐格重复关联定义。 */
export function projectRecordRows(db: Database.Database, containerId: string, ids: readonly string[], fields: readonly string[]): SemanticRecord[] {
  if (!ids.length) return [];
  const page = JSON.stringify(ids);
  // json_each 没有精确基数；固定从窗口出发，否则优化器可能先扫描项目里所有对象的宽值行。
  const rows = db.prepare<[string], { id: string; positionKey: string; revision: number; claimedByConversationId: string | null; lastActivityAt: number | null }>(`SELECT r.id,
    r.position_key AS positionKey, v.revision, a.claimed_by AS claimedByConversationId,a.last_activity AS lastActivityAt FROM json_each(?) page
    CROSS JOIN semantic_records r ON r.id = page.value
    CROSS JOIN semantic_object_values v ON v.object_kind = 'record' AND v.object_id = r.id LEFT JOIN semantic_record_activity a ON a.record_id=r.id ORDER BY page.key`).all(page);
  const values = new Map<string, Map<string, SemanticValue>>();
  if (fields.length) {
    const tags = db.prepare<[string], { id: string; tag: string }>(`SELECT t.object_id AS id, t.tag_id AS tag
      FROM json_each(?) page CROSS JOIN semantic_object_tags t ON t.object_kind = 'record' AND t.object_id = page.value`).all(page);
    const wanted = [...new Set(fields)];
    const referenceFields = new Set<string>();
    const byTag = new Map<string, Set<string>>();
    for (const row of db.prepare<[string, string], { tag: string; field: string; type: string }>(`SELECT f.tag_id AS tag, f.property_id AS field,p.value_type AS type
      FROM semantic_tag_fields f JOIN semantic_tags t ON t.id=f.tag_id AND t.deleted_at IS NULL
      JOIN semantic_properties p ON p.id=f.property_id AND p.deleted_at IS NULL
      WHERE f.tag_id IN (SELECT value FROM json_each(?)) AND f.property_id IN (SELECT value FROM json_each(?))`)
      .all(JSON.stringify([...new Set(tags.map(t => t.tag))]), JSON.stringify(wanted))) {
      const set = byTag.get(row.tag) ?? new Set<string>();
      set.add(row.field);
      if (row.type === 'object_refs' || row.type === 'asset_refs') referenceFields.add(row.field);
      byTag.set(row.tag, set);
    }
    const visible = new Map<string, Set<string>[]>();
    for (const { id, tag } of tags) {
      const set = byTag.get(tag);
      if (!set) continue;
      const list = visible.get(id) ?? [];
      list.push(set);
      visible.set(id, list);
    }
    if (referenceFields.size) for (const [id, cells] of readReferenceCells(db,'record',ids,[...referenceFields])) {
      values.set(id,new Map([...cells].filter(([field]) => visible.get(id)?.some(set => set.has(field)))));
    }
    // 多路径 json_extract 一次取回一行的投影并保留 JSON 布尔值；分组以遵守 SQLite 的函数实参上限。
    const requested = [...new Set([...byTag.values()].flatMap(set => [...set]))].filter(field => !referenceFields.has(field));
    for (let offset = 0; offset < requested.length; offset += 100) {
      const group = requested.slice(offset, offset + 100);
      const expr = group.length === 1 ? 'json_array(v.property_values -> ?)'
        : `json_extract(v.property_values, ${group.map(() => '?').join(',')})`;
      const cells = db.prepare<unknown[], { id: string; cells: string }>(`SELECT v.object_id AS id, ${expr} AS cells
        FROM json_each(?) page CROSS JOIN semantic_object_values v ON v.object_kind='record' AND v.object_id=page.value`)
        .all(...group.map(id => `$.${JSON.stringify(id)}`), page);
      for (const row of cells) {
        const data: unknown = JSON.parse(row.cells);
        if (!Array.isArray(data)) throw new Error('记录窗口的字段投影不是数组');
        const allowed = visible.get(row.id);
        const result = values.get(row.id) ?? new Map<string, SemanticValue>();
        for (const [index, field] of group.entries()) {
          const value: unknown = data[index];
          if (value === null || !allowed?.some(set => set.has(field))) continue;
          if (!isValue(value)) throw new Error(`记录 ${row.id} 的字段 ${field} 不是可读的语义值`);
          result.set(field, value);
        }
        values.set(row.id, result);
      }
    }
  }
  return rows.map(row => ({ ...row, containerId, inTrash: false,
    values: Object.fromEntries(values.get(row.id) ?? []) }));
}

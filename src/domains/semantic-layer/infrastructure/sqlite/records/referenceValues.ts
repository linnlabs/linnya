import type Database from 'better-sqlite3';
import {
  StructuredSemanticValueSchema,
  type SemanticTarget,
  type SemanticValue,
  type StructuredSemanticValue,
} from '@app/schemas/semantic-field-values';
import type { SemanticObjectRef } from '../../../definitions/semanticLayer';

type ReferenceCell = Extract<StructuredSemanticValue, { kind: 'relation' | 'assets' }>;

/** 一次读一页内所需的引用列，按 ord 聚合，选定资产与资产次序分别保留。 */
export function readReferenceCells(
  db: Database.Database,
  kind: string,
  ids: readonly string[],
  fields: readonly string[]
) {
  const cells = new Map<string, Map<string, ReferenceCell>>();
  const predicate = `source_kind=? AND source_id IN (SELECT value FROM json_each(?)) AND field_id IN (SELECT value FROM json_each(?))`;
  const groups = (id: string) => {
    const byField = cells.get(id) ?? new Map<string, ReferenceCell>();
    cells.set(id, byField);
    return byField;
  };
  const args = [kind, JSON.stringify(ids), JSON.stringify(fields)];
  const aggregate = (table: string, cell: string) =>
    db
      .prepare<
        string[],
        { source_id: string; field_id: string; value: string }
      >(`SELECT source_id,field_id,${cell} AS value FROM ${table} WHERE ${predicate} GROUP BY source_id,field_id`)
      .all(...args);
  const relations = aggregate(
    'semantic_relations',
    `json_object('kind','relation','targets',json_group_array(json_object('kind',target_kind,'id',target_id) ORDER BY ord))`
  );
  const assets = aggregate(
    'semantic_asset_refs',
    `json_object('kind','assets','assetIds',json_group_array(asset_id ORDER BY ord),'selectedAssetId',max(asset_id) FILTER (WHERE selected=1))`
  );
  for (const row of [...relations, ...assets]) {
    const cell = StructuredSemanticValueSchema.parse(JSON.parse(row.value));
    if (cell.kind !== 'relation' && cell.kind !== 'assets') throw new Error('引用值的存储种类不符');
    groups(row.source_id).set(row.field_id, cell);
  }
  return cells;
}

/** 当前 JSON 的 null 表示本格另有引用行，历史快照则直接保存完整目标列表。
 * 列表读取按整页合并身份，避免文档查询每遇到一个引用字段就查一次表。
 */
export function readSemanticValueRows<T extends { id: string; property_values: string | null }>(
  db: Database.Database,
  kind: SemanticObjectRef['kind'],
  rows: readonly T[]
) {
  const ids: string[] = [];
  const fields = new Set<string>();
  const drafts = rows.map(row => {
    const cells: Record<string, SemanticValue | null> =
      row.property_values === null ? {} : JSON.parse(row.property_values);
    const keys = Object.keys(cells).filter(key => cells[key] === null);
    if (keys.length) ids.push(row.id);
    for (const key of keys) fields.add(key);
    return { row, cells };
  });
  const references = fields.size ? readReferenceCells(db, kind, ids, [...fields]) : undefined;
  return drafts.map(({ row, cells }) => {
    const refs = references?.get(row.id);
    const values: Record<string, SemanticValue> = Object.fromEntries(
      Object.entries(cells).map(([key, value]) => {
        const cell = value ?? refs?.get(key);
        if (cell === undefined) throw new Error('引用字段缺少已登记的边');
        return [key, cell];
      })
    );
    return { row, values };
  });
}

export function readSemanticValues(db: Database.Database, ref: SemanticObjectRef, json: string) {
  return readSemanticValueRows(db, ref.kind, [{ id: ref.id, property_values: json }])[0].values;
}

export function storeReferenceCells(
  db: Database.Database,
  source: SemanticObjectRef,
  values: Readonly<Record<string, SemanticValue>>,
  before: Readonly<Record<string, SemanticValue>>
) {
  const current: Record<string, SemanticValue | null> = { ...values };
  const isRef = (v: SemanticValue | undefined): v is ReferenceCell =>
    typeof v === 'object' && 'kind' in v && (v.kind === 'relation' || v.kind === 'assets');
  for (const key of new Set([...Object.keys(values), ...Object.keys(before)])) {
    const value = values[key],
      old = before[key];
    if (isRef(value)) current[key] = null;
    if (!isRef(value) && !isRef(old)) continue;
    if (JSON.stringify(value) === JSON.stringify(old)) continue;
    if (isRef(old)) {
      const table = old.kind === 'relation' ? 'semantic_relations' : 'semantic_asset_refs';
      db.prepare(`DELETE FROM ${table} WHERE source_kind=? AND source_id=? AND field_id=?`).run(
        source.kind,
        source.id,
        key
      );
    }
    if (!isRef(value)) continue;
    const cols = [
      source.kind,
      source.id,
      source.kind === 'document' ? source.id : null,
      source.kind === 'record' ? source.id : null,
      key,
    ];
    if (value.kind === 'relation') {
      const identity = db.prepare(
        'INSERT OR IGNORE INTO semantic_relation_targets(kind,id) VALUES (?,?)'
      );
      const insert = db.prepare(
        'INSERT INTO semantic_relations(source_kind,source_id,document_id,record_id,field_id,ord,target_kind,target_id) VALUES (?,?,?,?,?,?,?,?)'
      );
      value.targets.forEach((ref: SemanticTarget, ord) => {
        identity.run(ref.kind, ref.id);
        insert.run(...cols, ord, ref.kind, ref.id);
      });
    } else {
      const insert = db.prepare(
        'INSERT INTO semantic_asset_refs(source_kind,source_id,document_id,record_id,field_id,ord,asset_id,selected) VALUES (?,?,?,?,?,?,?,?)'
      );
      value.assetIds.forEach((id, ord) =>
        insert.run(...cols, ord, id, Number(id === value.selectedAssetId))
      );
    }
  }
  return current;
}

/** 当前值中的 null 是边表占位符，历史快照保留完整引用。边、来源和定义在同一次发布中切换。 */
export function publishRetypeReferenceEdges(db: Database.Database,field: string) {
  if (!db.prepare('SELECT 1 FROM retype_stage.cells WHERE reference AND apply_cell LIMIT 1').get()) return;
  for (const table of ['semantic_relations','semantic_asset_refs']) {
    db.prepare(`DELETE FROM ${table} WHERE field_id=? AND (source_kind,source_id) IN
      (SELECT kind,id FROM retype_stage.cells WHERE reference AND apply_cell AND before IS NOT after)`).run(field);
  }
  const targets=`FROM retype_stage.cells p CROSS JOIN json_each(p.after,'$.targets') e
    WHERE p.reference AND p.apply_cell AND p.before IS NOT p.after AND p.after->>'kind'='relation'`;
  db.exec(`INSERT OR IGNORE INTO semantic_relation_targets(kind,id) SELECT e.value->>'kind',e.value->>'id' ${targets}`);
  const identity="p.kind,p.id,CASE p.kind WHEN 'document' THEN p.id END,CASE p.kind WHEN 'record' THEN p.id END,?,e.key";
  db.prepare(`INSERT INTO semantic_relations(source_kind,source_id,document_id,record_id,field_id,ord,target_kind,target_id)
    SELECT ${identity},e.value->>'kind',e.value->>'id' ${targets}`).run(field);
  db.prepare(`INSERT INTO semantic_asset_refs(source_kind,source_id,document_id,record_id,field_id,ord,asset_id,selected)
    SELECT ${identity},e.value,e.value IS (p.after->>'selectedAssetId') FROM retype_stage.cells p CROSS JOIN json_each(p.after,'$.assetIds') e
    WHERE p.reference AND p.apply_cell AND p.before IS NOT p.after AND p.after->>'kind'='assets'`).run(field);
}

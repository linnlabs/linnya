import type Database from 'better-sqlite3';
import type { SemanticValue } from '@app/schemas/semantic-field-values';
import { createRecordVersionPageWriter, KEPT_SEMANTIC_VERSIONS } from '../semanticObjectStorage';

export interface FieldPageRow {
  id: string;
  revision: number;
  tags: string;
  value: SemanticValue;
  values: Readonly<Record<string, SemanticValue>>;
}

/**
 * 给一页记录补写同一个字段：当前值与版本快照和一次普通写入相同，来源由调用方决定。
 * 每页一组 SQL，避免反复编译带触发器的写语句。引用类的值存在边表，当前值里只放占位的 null。
 */
export function createFieldPageWriter(
  db: Database.Database,
  field: string,
  at: number,
  {
    reference = false,
    stamp = {},
    generated = false,
  }: {
    reference?: boolean;
    /** 各行相同、随这次写入一起更新的系统列值，调用方须同时放进 `values`。 */
    stamp?: Readonly<Record<string, SemanticValue>>;
    /** 给系统列补值时不动内容的更新时间，没有账目的老行靠它推断最近一次修改。 */
    generated?: boolean;
  } = {}
) {
  const stamped = Object.entries(stamp);
  const stampArguments = stamped.map((_, index) => `,@path${index},jsonb(@stamp${index})`).join('');
  const stampParameters = Object.fromEntries(
    stamped.flatMap(([id, value], index) => [
      [`path${index}`, '$.' + JSON.stringify(id)],
      [`stamp${index}`, JSON.stringify(value)],
    ])
  );
  // 以本页身份为外层逐个查主键；UPDATE FROM 在无统计信息的新库中会先遍历整个记录表。
  const current =
    db.prepare(`INSERT INTO semantic_object_values(object_kind,object_id,record_id,revision,property_values,updated_at)
    SELECT 'record',v.object_id,v.record_id,v.revision+1,jsonb_set(v.property_values,@path,CASE WHEN @reference THEN NULL ELSE jsonb(p.value->'value') END${stampArguments}),CASE WHEN @generated THEN v.updated_at ELSE @at END
    FROM json_each(@rows) p CROSS JOIN semantic_object_values v ON v.object_kind='record' AND v.object_id=p.value->>'id' WHERE true
    ON CONFLICT(object_kind,object_id) DO UPDATE SET revision=excluded.revision,property_values=excluded.property_values,updated_at=excluded.updated_at`);
  const writeVersions = createRecordVersionPageWriter(db);
  return (rows: readonly FieldPageRow[], json = JSON.stringify(rows)) => {
    current.run({
      ...stampParameters,
      at,
      path: '$.' + JSON.stringify(field),
      reference: Number(reference),
      generated: Number(generated),
      rows: json,
    });
    writeVersions(
      json,
      at,
      rows.some(row => row.revision > KEPT_SEMANTIC_VERSIONS)
    );
  };
}

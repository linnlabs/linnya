import type Database from 'better-sqlite3';
import {
  stampValue,
  type SemanticGeneratedKind,
  type SemanticRecordStamp,
  type SemanticStampKind,
  type SemanticValue,
} from '@app/schemas/semantic-field-values';
import { readRecordCreations, readRecordLastEdits } from '../../../../action-ledger';
import { backfillGeneratedField, requireRecordContainer } from './recordGeneratedFields';
import { allocateRecordNumbers, initializeRecordSequence } from './recordSequences';

type Values = Readonly<Record<string, SemanticValue>>;
const localUser = { kind: 'user', agentId: null, rootAgentId: null } as const;

/** 给一次写入合并好的值盖上系统列：新行取号并写全部系统列，已有的行只更新修改时间和修改人。 */
export function fillSystemFields(
  db: Database.Database,
  container: string,
  fields: ReadonlyMap<string, SemanticGeneratedKind>,
  values: Values,
  stamp: SemanticRecordStamp,
  created: boolean
): Record<string, SemanticValue> {
  return {
    ...values,
    ...(created && allocateRecordNumbers(db, container)),
    ...stampValues(fields, stamp, created),
  };
}

/** 这次写入该写的时间和执行者：新行全写，已有的行不动创建时间。编号另由水位分配。 */
export function stampValues(
  fields: ReadonlyMap<string, SemanticGeneratedKind>,
  stamp: SemanticRecordStamp,
  created: boolean
): Record<string, SemanticValue> {
  const values: Record<string, SemanticValue> = {};
  for (const [id, kind] of fields)
    if (kind !== 'sequence' && (created || kind !== 'created_time'))
      values[id] = stampValue(kind, stamp);
  return values;
}

/** 登记新建的系统列，给已有的行（含回收站里的）补值。order 只影响编号。 */
export function initializeGeneratedField(
  db: Database.Database,
  tagId: string,
  fieldId: string,
  kind: SemanticGeneratedKind,
  at: number,
  order?: 'created' | 'position'
) {
  if (kind === 'sequence') initializeRecordSequence(db, tagId, fieldId, at, order);
  else initializeSystemField(db, tagId, fieldId, kind, at);
}

function initializeSystemField(
  db: Database.Database,
  tagId: string,
  fieldId: string,
  kind: SemanticStampKind,
  at: number
) {
  const container = requireRecordContainer(db, tagId);
  db.prepare(
    'INSERT INTO semantic_record_system_fields(field_id,container_id,kind) VALUES(?,?,?)'
  ).run(fieldId, container, kind);
  const ids = db
    .prepare<[string], { id: string }>(
      'SELECT id FROM semantic_records WHERE container_id=? ORDER BY id'
    )
    .all(container)
    .map(row => row.id);
  // 没有账目的行只在账本建立之前写入过：新建取最早一版的时间，修改取当前值的更新时间，算本机用户。
  const undocumented = db.prepare<[string], { id: string; first_at: number; updated_at: number }>(
    `SELECT v.object_id AS id,v.updated_at,(SELECT recorded_at FROM semantic_published_versions
       WHERE object_kind='record' AND object_id=v.object_id ORDER BY revision LIMIT 1) AS first_at
     FROM json_each(?) p CROSS JOIN semantic_object_values v ON v.object_kind='record' AND v.object_id=p.value`
  );
  backfillGeneratedField(db, fieldId, ids, at, page => {
    const stamps = new Map<string, SemanticRecordStamp>();
    if (kind === 'created_time')
      for (const [id, birth] of readRecordCreations(db, page))
        stamps.set(id, { at: birth.at, by: localUser });
    else
      for (const [id, { at: edited, ...by }] of readRecordLastEdits(db, page))
        stamps.set(id, { at: edited, by });
    const missing = page.filter(id => !stamps.has(id));
    if (missing.length)
      for (const row of undocumented.all(JSON.stringify(missing)))
        stamps.set(row.id, {
          at: kind === 'created_time' ? row.first_at : row.updated_at,
          by: localUser,
        });
    return new Map(Array.from(stamps, ([id, stamp]) => [id, stampValue(kind, stamp)]));
  });
}

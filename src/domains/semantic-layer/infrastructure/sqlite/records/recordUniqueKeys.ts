import type Database from 'better-sqlite3';
import type { SemanticRecordUniquePort } from '@linnya/plugin-host-contract/backend/semanticFields';
import type { SemanticRecordWriteFailure } from '@linnya/plugin-host-contract/backend/semanticRecords';
import { SemanticLayerError } from '../../../definitions/semanticLayer';
import { createWorkspaceWriteTransaction } from '../../../../../infra/sqlite/workspaceWriteTransaction';
import { recordUniqueKey } from '../../../features/records/functions/recordUniqueKey';

interface Rule {
  container: string;
  field: string;
  type: string;
  ignoreCase: number;
}
const rules = `SELECT u.container_id AS container,u.field_id AS field,u.ignore_case AS ignoreCase,p.value_type AS type
  FROM semantic_record_unique_rules u JOIN semantic_properties p ON p.id=u.field_id`;

function statements(db: Database.Database) {
  return {
    forRecord: db.prepare<
      [string],
      Rule & { deleted: number | null }
    >(`SELECT c.*, r.deleted_at AS deleted FROM semantic_records r
      CROSS JOIN (${rules}) c ON c.container=r.container_id WHERE r.id=?`),
    remove: db.prepare('DELETE FROM semantic_record_unique_keys WHERE record_id=?'),
    reserve:
      db.prepare(`INSERT INTO semantic_record_unique_keys(container_id,field_id,value_key,record_id)
      VALUES(?,?,?,?) ON CONFLICT(container_id,field_id,value_key) DO NOTHING`),
    owner: db.prepare<
      [string, string, string],
      { id: string; revision: number }
    >(`SELECT k.record_id AS id,v.revision
      FROM semantic_record_unique_keys k CROSS JOIN semantic_object_values v ON v.object_kind='record' AND v.object_id=k.record_id
      WHERE k.container_id=? AND k.field_id=? AND k.value_key=?`),
  };
}
const byConnection = new WeakMap<Database.Database, ReturnType<typeof statements>>();
function keys(db: Database.Database) {
  let prepared = byConnection.get(db);
  if (!prepared) {
    prepared = statements(db);
    byConnection.set(db, prepared);
  }
  return prepared;
}

/** 以 SQLite 的唯一键裁决。只在占用失败后查询已有记录，供调用方解释冲突。 */
function reserve(db: Database.Database, rule: Rule, id: string, value: unknown) {
  const key = recordUniqueKey(rule.type, rule.ignoreCase, value);
  if (key === null) return;
  const args = [rule.container, rule.field, key] as const;
  if (keys(db).reserve.run(...args, id).changes) return;
  const owner = keys(db).owner.get(...args);
  if (!owner) throw new Error('唯一键缺少所属记录');
  return { value: key, rowId: id, conflictId: owner.id };
}

export class RecordUniqueConflict extends SemanticLayerError {
  constructor(readonly failure: Extract<SemanticRecordWriteFailure, { kind: 'unique_conflict' }>) {
    super(
      'unique_conflict',
      `字段 ${failure.fieldId} 的值已由记录 ${failure.conflictId} 使用。`,
      failure
    );
  }
}

/** 记录端口、直接改属性、历史恢复和回收状态都在这个快照边界汇合。隐藏字段保留原值及其占用。 */
export function indexRecordValues(
  db: Database.Database,
  id: string,
  values: Readonly<Record<string, unknown>>
) {
  const prepared = keys(db);
  const current = prepared.forRecord.all(id);
  if (!current.length) return;
  prepared.remove.run(id);
  for (const rule of current) {
    if (rule.deleted !== null) continue;
    const conflict = reserve(db, rule, id, values[rule.field]);
    if (conflict)
      throw new RecordUniqueConflict({
        kind: 'unique_conflict',
        fieldId: rule.field,
        id,
        conflictId: conflict.conflictId,
      });
  }
}

/** 开启和改型只扫描目标容器。分段读取限制内存，冲突总数按每个键除第一行外的行数计算。 */
function rebuild(db: Database.Database, rule: Rule, showSamples: boolean) {
  if (!['text', 'number', 'url', 'date', 'datetime'].includes(rule.type))
    throw new SemanticLayerError(
      'unique_unsupported',
      '目标类型不支持唯一值，请先解除该字段的唯一约束。'
    );
  const { container, field } = rule;
  db.prepare('DELETE FROM semantic_record_unique_keys WHERE container_id=? AND field_id=?').run(
    container,
    field
  );
  const page = db.prepare<
    [string, string, string, string, string],
    { id: string; position: string; value: string | number | null }
  >(`SELECT r.id,r.position_key AS position,json_extract(v.property_values,?) AS value
    FROM semantic_records r CROSS JOIN semantic_object_values v ON v.object_kind='record' AND v.object_id=r.id
    WHERE r.container_id=? AND r.deleted_at IS NULL AND (r.position_key,r.id)>(?,?) AND json_type(v.property_values,?) IS NOT NULL
    ORDER BY r.position_key,r.id LIMIT 1024`);
  let position = '',
    after = '',
    count = 0;
  const path = '$.' + JSON.stringify(field);
  const samples: { value: string; rowId: string; conflictId: string }[] = [];
  for (;;) {
    const rows = page.all(path, container, position, after, path);
    if (!rows.length) break;
    for (const row of rows) {
      const conflict = reserve(db, rule, row.id, row.value);
      if (conflict) {
        count++;
        if (showSamples && samples.length < 5)
          samples.push({ ...conflict, value: String(row.value).slice(0, 200) });
      }
    }
    const last = rows[rows.length - 1];
    after = last.id;
    position = last.position;
  }
  if (count)
    throw new SemanticLayerError(
      'duplicate_values',
      `字段有 ${count} 条重复记录。${samples.map(s => `「${s.value}」 ${s.conflictId} 与 ${s.rowId}`).join('，')}`,
      { fieldId: field, count, samples }
    );
}

/** 字段改型及其撤回可跨项目，不把其他项目的值、行身份交给发起方。 */
export function rebuildUniqueField(db: Database.Database, field: string) {
  for (const rule of db.prepare<[string], Rule>(`${rules} WHERE u.field_id=?`).all(field))
    rebuild(db, rule, false);
}

export function createSqliteRecordUniquePort(
  db: Database.Database,
  container: string,
  checkAccess: () => void
): SemanticRecordUniquePort {
  const read = (field: string) =>
    db
      .prepare<[string, string], Rule>(`${rules} WHERE u.container_id=? AND u.field_id=?`)
      .get(container, field);
  return {
    list: db.transaction(() => {
      checkAccess();
      return db
        .prepare<[string], { field: string }>(
          'SELECT field_id AS field FROM semantic_record_unique_rules WHERE container_id=?'
        )
        .all(container)
        .map(row => row.field);
    }).deferred,
    set: createWorkspaceWriteTransaction(
      db,
      (tag: string, field: string, setting: { ignoreCase: boolean } | null) => {
        checkAccess();
        const property = db
          .prepare<[string, string], { type: string }>(
            `SELECT p.value_type AS type FROM semantic_properties p JOIN semantic_tag_fields f ON f.property_id=p.id
        JOIN semantic_tags t ON f.tag_id=t.id WHERE t.id=? AND p.id=? AND t.deleted_at IS NULL AND p.deleted_at IS NULL
        AND NOT EXISTS(SELECT 1 FROM semantic_record_sequences WHERE field_id=p.id)
        AND NOT EXISTS(SELECT 1 FROM semantic_record_system_fields WHERE field_id=p.id)`
          )
          .get(tag, field);
        if (!property)
          throw new SemanticLayerError('field_not_available', '字段不可用或由系统生成。');
        const prior = read(field);
        if (!setting) {
          if (!prior) return false;
          db.prepare(
            'DELETE FROM semantic_record_unique_rules WHERE container_id=? AND field_id=?'
          ).run(container, field);
        } else {
          const ignoreCase = Number(setting.ignoreCase);
          if (prior?.ignoreCase === ignoreCase) return false;
          db.prepare(
            `INSERT INTO semantic_record_unique_rules VALUES(?,?,?) ON CONFLICT(container_id,field_id) DO UPDATE SET ignore_case=excluded.ignore_case`
          ).run(container, field, ignoreCase);
          rebuild(db, { container, field, ignoreCase, type: property.type }, true);
        }
        db.prepare(
          'INSERT INTO semantic_record_definition_clock VALUES(1,1) ON CONFLICT(id) DO UPDATE SET revision=revision+1'
        ).run();
        return true;
      }
    ),
    lookup: db.transaction((field: string, values: readonly unknown[]) => {
      checkAccess();
      const rule = read(field);
      if (!rule) throw new SemanticLayerError('invalid_query', '该字段没有唯一约束。');
      const { owner } = keys(db);
      return values.map(value => {
        const key = recordUniqueKey(rule.type, rule.ignoreCase, value);
        return key === null ? null : { key, owner: owner.get(container, field, key) ?? null };
      });
    }).deferred,
  };
}

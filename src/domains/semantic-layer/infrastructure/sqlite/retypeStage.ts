import type Database from 'better-sqlite3';
import type { SemanticObjectRef, SemanticValue } from '../../definitions/semanticLayer';
import { SemanticLayerError } from '../../definitions/semanticLayer';
import { readReferenceCells, readSemanticValues } from './records/referenceValues';

const pageSize = 512;
export const RETYPE_WRITE_PAGE = 2048;
export function* retypePageRanges(db: Database.Database) {
  const end =
    db
      .prepare<[], { seq: number }>('SELECT seq FROM retype_stage.cells ORDER BY seq DESC LIMIT 1')
      .get()?.seq ?? 0;
  for (let first = 1; first <= end; first += RETYPE_WRITE_PAGE)
    yield { first, last: first + RETYPE_WRITE_PAGE - 1 };
}

interface StageRow {
  seq: number;
  kind: SemanticObjectRef['kind'];
  id: string;
  before: string | null;
  original: string | null;
  expected: string | null;
}

interface FieldCell {
  kind: SemanticObjectRef['kind'];
  id: string;
  before: string | null;
}
/** 当前 JSON 的 null 是边表占位符。同一页、同一种对象的引用只读一次。 */
export function* hydrateRetypePage<T extends FieldCell>(
  db: Database.Database,
  field: string,
  page: readonly T[]
) {
  const missing = new Map<SemanticObjectRef['kind'], string[]>();
  for (const cell of page)
    if (cell.before === 'null') {
      const ids = missing.get(cell.kind);
      if (ids) ids.push(cell.id);
      else missing.set(cell.kind, [cell.id]);
    }
  const refs = new Map(
    [...missing].map(([kind, ids]) => [kind, readReferenceCells(db, kind, ids, [field])])
  );
  for (const item of page) {
    const value: SemanticValue | undefined =
      item.before === null
        ? undefined
        : item.before === 'null'
          ? refs.get(item.kind)?.get(item.id)?.get(field)
          : JSON.parse(item.before);
    if (item.before !== null && value === undefined) throw new Error('引用字段缺少已登记的边');
    yield { item, ref: { kind: item.kind, id: item.id }, value };
  }
}

/** 空文件名由 SQLite 创建私有临时数据库，随连接关闭自动删除。即使 Host 已开启布局事务也可使用。 */
export function createRetypeStage(
  db: Database.Database,
  field: string,
  ordered: boolean,
  undo?: { id: string; historyToken?: string }
) {
  if (!db.prepare("SELECT 1 FROM pragma_database_list WHERE name='retype_stage'").get())
    db.exec("ATTACH DATABASE '' AS retype_stage");
  db.exec(`DROP TABLE IF EXISTS retype_stage.cells;
    CREATE TABLE retype_stage.cells(seq INTEGER PRIMARY KEY,kind TEXT NOT NULL,id TEXT NOT NULL,
      revision INTEGER NOT NULL,before TEXT,after TEXT,reference INTEGER NOT NULL DEFAULT 0,
      original TEXT,expected TEXT,apply_cell INTEGER NOT NULL DEFAULT 1,adjusted INTEGER NOT NULL DEFAULT 0, UNIQUE(kind,id))`);
  const path = '$.' + JSON.stringify(field);
  // 写的只是临时库；WAL 的工作区读快照不会占用普通保存需要的写锁。
  db.prepare(
    `INSERT INTO retype_stage.cells(kind,id,revision,before)
    SELECT object_kind,object_id,revision,property_values -> @path FROM semantic_object_values
    WHERE json_type(property_values,@path) IS NOT NULL ${ordered ? 'ORDER BY updated_at,object_id,object_kind' : ''}`
  ).run({ path });
  if (undo) {
    const source =
      undo.historyToken === undefined
        ? `SELECT e.value->>'kind' kind,e.value->>'id' id,e.value->'before' original,e.value->'after' expected
        FROM semantic_schema_changes c CROSS JOIN json_each(c.undo_json,'$.values') e WHERE c.id=@source`
        : `SELECT kind,id,before_json original,coalesce(after_json,'null') expected FROM semantic_retype_cells WHERE token=@source`;
    db.prepare(
      `INSERT INTO retype_stage.cells(kind,id,revision,before,original,expected)
      SELECT v.object_kind,v.object_id,v.revision,v.property_values -> @path,e.original,e.expected
      FROM (${source}) e CROSS JOIN semantic_object_values v ON (v.object_kind,v.object_id)=(e.kind,e.id)
      WHERE 1 ON CONFLICT(kind,id) DO UPDATE SET original=excluded.original,expected=excluded.expected`
    ).run({ path, source: undo.historyToken ?? undo.id });
  }
  const page = db.prepare<[number, number], StageRow>(`SELECT seq,kind,id,before,original,expected
    FROM retype_stage.cells WHERE seq>? ORDER BY seq LIMIT ?`);
  function* rows() {
    let cursor = 0;
    for (;;) {
      const batch = page.all(cursor, pageSize);
      if (!batch.length) return;
      yield* hydrateRetypePage(db, field, batch);
      cursor = batch[batch.length - 1].seq;
    }
  }
  const write = db.prepare(
    'UPDATE retype_stage.cells SET before=?,after=?,reference=? WHERE seq=?'
  );
  function put(seq: number, before: SemanticValue | undefined, after: SemanticValue | undefined) {
    const edge = (v: SemanticValue | undefined) =>
      typeof v === 'object' && 'kind' in v && (v.kind === 'relation' || v.kind === 'assets');
    write.run(
      before === undefined ? null : JSON.stringify(before),
      after === undefined ? null : JSON.stringify(after),
      Number(edge(before) || edge(after)),
      seq
    );
  }
  // 比较目标字段，允许同一对象的其他列在准备与提交之间继续保存。
  function validate() {
    const changes = db.prepare<
      [string],
      { kind: SemanticObjectRef['kind']; id: string; before: string | null; current: string | null }
    >(`
      SELECT p.kind,p.id,p.before,v.property_values -> ? AS current
      FROM retype_stage.cells p LEFT JOIN semantic_object_values v ON (v.object_kind,v.object_id)=(p.kind,p.id)
      WHERE v.revision IS NOT p.revision`);
    let edited = false;
    for (const changed of changes.iterate(path)) {
      edited = true;
      const current =
        changed.current === 'null'
          ? JSON.stringify(
              readSemanticValues(db, changed, JSON.stringify({ [field]: null }))[field]
            )
          : changed.current === null
            ? null
            : JSON.stringify(JSON.parse(changed.current));
      if (current !== changed.before)
        throw new SemanticLayerError('revision_conflict', '这一列的值已变化，请重新预览');
    }
    const added = db
      .prepare(
        `SELECT 1 FROM semantic_object_values v WHERE json_type(v.property_values,?) IS NOT NULL
      AND NOT EXISTS(SELECT 1 FROM retype_stage.cells p WHERE (p.kind,p.id)=(v.object_kind,v.object_id)) LIMIT 1`
      )
      .get(path);
    if (added) throw new SemanticLayerError('revision_conflict', '这一列的值已变化，请重新预览');
    return edited;
  }
  return { rows, put, validate };
}

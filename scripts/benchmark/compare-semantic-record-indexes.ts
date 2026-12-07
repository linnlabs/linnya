import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { configureSqliteConnection } from '../../src/infra/sqlite/connectionOnly';
import { createWorkspaceWriteTransaction } from '../../src/infra/sqlite/workspaceWriteTransaction';
import { createSqliteRecordCollection } from '../../src/domains/semantic-layer/infrastructure/sqlite/records/createSqliteRecordCollection';
import { recordFieldVisible } from '../../src/domains/semantic-layer/infrastructure/sqlite/records/fieldOrder';
import { projectRecordRows } from '../../src/domains/semantic-layer/infrastructure/sqlite/records/recordProjection';

function measure<T>(run: () => T) {
  const start = performance.now();
  const value = run();
  return { ms: performance.now() - start, value };
}
function distribution(values: number[]) {
  const sorted = values.slice(6).sort((a, b) => a - b);
  return {
    p50: sorted[Math.ceil(sorted.length * 0.5) - 1],
    p95: sorted[Math.ceil(sorted.length * 0.95) - 1],
  };
}

/** 只在合成库对比一列数值的两种存放位置。两者都含空值、回收标记及正反向索引。 */
export function compareRecordIndexes(path: string, fieldIds: readonly string[]) {
  const field = fieldIds[0];
  const jsonPath = `$.${JSON.stringify(field)}`;
  const byField = {
    containerId: 'book',
    sort: { kind: 'field', fieldId: field, direction: 'asc' },
  } as const;
  function open() {
    const db = new Database(path);
    configureSqliteConnection(db);
    return db;
  }
  function temporary(db: Database.Database) {
    const port = createSqliteRecordCollection(db, 'project', {
      documents: {
        read: id =>
          id === 'book' ? { nodeType: 'container', projectId: 'project', deletedAt: null } : null,
      },
      acceptsRecords: type => type === 'container',
    });
    return () => {
      const result = port.readWindow({ query: byField, fieldIds, limit: 200 });
      assert(result.kind === 'page' && result.rows.length === 200);
      return result.rows.map(r => r.id);
    };
  }
  function durable(db: Database.Database) {
    const first = db.prepare<[], { id: string }>(
      `SELECT id FROM bench_field_order WHERE container_id='book' AND deleted_at IS NULL AND missing=0 ORDER BY sort_value,id LIMIT 200`
    );
    return db.transaction(() => {
      const ids = first.all().map(r => r.id);
      assert.equal(ids.length, 200);
      return projectRecordRows(db, 'book', ids, fieldIds).map(r => r.id);
    }).deferred;
  }
  // 相同的 50 次排序值编辑及事务边界；除主表和正式水位外，只让持久方案同步更新它的索引。
  function editWindows(db: Database.Database, read: () => string[], persist: boolean) {
    const update = db.prepare(
      `UPDATE semantic_object_values SET property_values=jsonb_set(property_values,?,?) WHERE object_kind='record' AND object_id=?`
    );
    const indexed = persist
      ? db.prepare('UPDATE bench_field_order SET sort_value=? WHERE id=?')
      : undefined;
    const save = createWorkspaceWriteTransaction(db, (round: number) => {
      for (let n = 1; n <= 50; n++) {
        const ordinal = round * 50 + n,
          id = `r${String(ordinal).padStart(6, '0')}`,
          value = 10000 + ordinal;
        update.run(jsonPath, value, id);
        indexed?.run(value, id);
      }
    });
    const writes: number[] = [],
      reads: number[] = [];
    for (let round = 0; round < 45; round++) {
      writes.push(measure(() => save(round)).ms);
      reads.push(measure(read).ms);
    }
    return { write50Ms: distribution(writes), followingWindowMs: distribution(reads) };
  }
  let db = open();
  try {
    const firstTemp = measure(temporary(db));
    const bytes = db
      .prepare<
        [],
        { n: number }
      >("SELECT (SELECT page_size FROM pragma_page_size('temp')) * (SELECT page_count FROM pragma_page_count('temp')) AS n")
      .get()?.n;
    db.close();
    db = open();
    const read = temporary(db);
    const reopenedTemp = measure(read);
    assert.deepEqual(firstTemp.value, reopenedTemp.value);
    const tempEdits = editWindows(db, read, false);
    // 还原样本的排序值，持久方案也从同样的内容和同样的热页条件开始。
    createWorkspaceWriteTransaction(db, () => {
      const reset = db.prepare(
        `UPDATE semantic_object_values SET property_values=jsonb_set(property_values,?,?) WHERE object_kind='record' AND object_id=?`
      );
      for (let n = 1; n <= 2250; n++)
        reset.run(jsonPath, n % 317, `r${String(n).padStart(6, '0')}`);
    })();
    db.pragma('wal_checkpoint(TRUNCATE)');
    db.close();
    db = open();
    const firstDurable = measure(() => {
      createWorkspaceWriteTransaction(db, () => {
        db.exec(`CREATE TABLE bench_field_order(id TEXT PRIMARY KEY,container_id TEXT NOT NULL,deleted_at INTEGER, sort_value,missing INTEGER GENERATED ALWAYS AS(sort_value IS NULL) VIRTUAL) WITHOUT ROWID;
          CREATE INDEX bench_field_asc ON bench_field_order(container_id,deleted_at,missing,sort_value,id);
          CREATE INDEX bench_field_desc ON bench_field_order(container_id,deleted_at,missing,sort_value DESC,id)`);
        db.prepare(
          `WITH cells AS MATERIALIZED(SELECT r.id,r.deleted_at,CASE WHEN ${recordFieldVisible('r.id')} THEN v.property_values ->> ? END AS cell
          FROM semantic_records r CROSS JOIN semantic_object_values v ON v.object_kind='record' AND v.object_id=r.id WHERE r.container_id=?)
          INSERT INTO bench_field_order(id,container_id,deleted_at,sort_value) SELECT id,?,deleted_at,cell FROM cells`
        ).run(field, jsonPath, 'book', 'book');
      })();
      return durable(db)();
    });
    assert.deepEqual(firstDurable.value, firstTemp.value);
    db.pragma('wal_checkpoint(TRUNCATE)');
    const durableBytes = db
      .prepare<
        [],
        { n: number }
      >("SELECT sum(pgsize) AS n FROM dbstat('main',1) WHERE name IN ('bench_field_order','bench_field_asc','bench_field_desc')")
      .get()?.n;
    db.close();
    db = open();
    const persisted = durable(db);
    const reopenedDurable = measure(persisted);
    assert.deepEqual(reopenedDurable.value, firstTemp.value);
    return {
      temporary: { firstMs: firstTemp.ms, reopenMs: reopenedTemp.ms, bytes, ...tempEdits },
      persistent: {
        firstMs: firstDurable.ms,
        reopenMs: reopenedDurable.ms,
        bytes: durableBytes,
        ...editWindows(db, persisted, true),
      },
    };
  } finally {
    if (db.open) db.close();
  }
}

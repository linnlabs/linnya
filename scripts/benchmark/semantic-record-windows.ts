import { compareRecordWriteTimes } from './compare-record-write-times';
import {
  benchmarkRecordConditions,
  conditionCells,
  conditionFieldTypes,
  benchOptions,
} from './semantic-record-conditions';
import { compareRecordIndexes } from './compare-semantic-record-indexes';
/** 磁盘工作区、稠密的合成值。取样走正式读取入口，建库和首次预热均不计入读延迟。 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { generateNKeysBetween } from 'fractional-indexing';
import { configureSqliteConnection } from '../../src/infra/sqlite/connectionOnly';
import { createWorkspaceWriteTransaction } from '../../src/infra/sqlite/workspaceWriteTransaction';
import { SEMANTIC_LAYER_SCHEMAS } from '../../src/domains/semantic-layer/infrastructure/sqlite/semanticLayer.schema';
import { recordSemanticObjectVersion } from '../../src/domains/semantic-layer/infrastructure/sqlite/semanticObjectStorage';
import { createSqliteRecordCollection } from '../../src/domains/semantic-layer/infrastructure/sqlite/records/createSqliteRecordCollection';
import type { SemanticDocumentPort } from '../../src/domains/semantic-layer/definitions/semanticLayer';

const dir = mkdtempSync(join(process.cwd(), '.tmp_record_bench_'));
const path = join(dir, 'workspace.sqlite');
const db = new Database(path);
try {
  configureSqliteConnection(db);
  db.exec(`CREATE TABLE workspace_nodes (id TEXT PRIMARY KEY, projectId TEXT, nodeType TEXT, deletedAt INTEGER);
    CREATE TABLE conversations (conversation_id TEXT PRIMARY KEY);
    INSERT INTO workspace_nodes VALUES ('book','project','container',NULL)`);
  for (const ddl of SEMANTIC_LAYER_SCHEMAS) db.exec(ddl);
  db.exec(`INSERT INTO semantic_record_containers (id) VALUES ('book');
    INSERT INTO semantic_tags (id,name,name_key,created_at) VALUES ('tag','样品','样品',0)`);
  const conditions = process.argv.includes('--conditions');
  const fields = Array.from({ length: 100 }, (_, i) => `f${String(i).padStart(3, '0')}`);
  const addField = db.prepare(
    `INSERT INTO semantic_properties (id,name,name_key,value_type,options_json,created_at) VALUES (?,?,?,?,?,0)`
  );
  for (const [i, id] of fields.entries()) {
    const type = (conditions && conditionFieldTypes[i - 12]) || (i === 0 ? 'number' : 'text');
    addField.run(
      id,
      id,
      id,
      type,
      JSON.stringify(type === 'select' || type === 'multi_select' ? benchOptions : [])
    );
    db.prepare(
      "INSERT INTO semantic_tag_fields(tag_id,property_id,position) VALUES ('tag',?,?)"
    ).run(id, i);
  }
  const count = 100000;
  const keys = generateNKeysBetween(null, null, count);
  const add = db.prepare(
    "INSERT INTO semantic_records (id,container_id,position_key,deleted_at) VALUES (?,'book',?,?)"
  );
  const tag = db.prepare(
    `INSERT INTO semantic_object_tags (object_kind,object_id,record_id,tag_id,created_at) VALUES ('record',?,?,'tag',0)`
  );
  const seed = createWorkspaceWriteTransaction(db, (start: number) => {
    for (let i = start; i < Math.min(start + 500, count); i++) {
      const id = `r${String(i).padStart(6, '0')}`;
      add.run(id, keys[i], i % 50 === 0 ? 1 : null);
      tag.run(id, id);
      const cells = {
        ...Object.fromEntries(
          fields.flatMap((field, n) =>
            conditions && conditionFieldTypes[n - 12]
              ? []
              : [[field, n === 0 ? i % 317 : `样品-${n}-${i}`]]
          )
        ),
        ...(conditions ? conditionCells(i) : {}),
      };
      recordSemanticObjectVersion(db, {
        kind: 'record',
        id,
        revision: 1,
        tagIds: ['tag'],
        values: cells,
        at: 1,
      });
    }
  });
  for (let i = 0; i < count; i += 500) seed(i);
  db.pragma('wal_checkpoint(TRUNCATE)');
  const doc = db.prepare<[string], NonNullable<ReturnType<SemanticDocumentPort['read']>>>(
    'SELECT projectId,nodeType,deletedAt FROM workspace_nodes WHERE id=?'
  );
  const reader = createSqliteRecordCollection(db, 'project', {
    documents: { read: id => doc.get(id) ?? null },
    acceptsRecords: t => t === 'container',
  });
  const manual = { containerId: 'book', sort: { kind: 'manual' } } as const;
  const byField = {
    containerId: 'book',
    sort: { kind: 'field', fieldId: fields[0], direction: 'asc' },
  } as const;
  const fieldIds = fields.slice(0, 12);
  const total = reader.count(manual).total;
  assert.equal(total, 98000);
  function anchors(query: typeof manual | typeof byField) {
    return [0, Math.floor(total * 0.9), total - 200].map(index => {
      const loc = reader.locate(query, index);
      assert(loc.kind === 'located' && loc.cursor);
      return loc.cursor;
    });
  }
  function time(operation: (i: number) => void) {
    const samples: number[] = [];
    for (let i = 0; i < 45; i++) {
      const start = performance.now();
      operation(i);
      const elapsed = performance.now() - start;
      if (i >= 6) samples.push(elapsed);
    }
    samples.sort((a, b) => a - b);
    return { p50: samples[19], p95: samples[37] };
  }
  function window(query: typeof manual | typeof byField) {
    const starts = anchors(query);
    return time(i => {
      const result = reader.readWindow({
        query,
        fieldIds,
        limit: 200,
        start: { kind: 'at', cursor: starts[i % 3] },
      });
      assert(
        result.kind === 'page' &&
          result.rows.length === 200 &&
          Object.keys(result.rows[0].values).length === 12
      );
    });
  }
  if (process.argv.includes('--write-times')) {
    const batch = ['book', ...Array.from({length:99},(_,i) => `empty-${i}`)];
    const addDocument = db.prepare("INSERT INTO workspace_nodes VALUES (?,'project','container',NULL)");
    for (const id of batch.slice(1)) addDocument.run(id);
    console.log({containers:batch.length,readTimesMs:time(() => {
      const times = reader.readLastWrittenAt(batch);
      assert.equal(Object.keys(times).length,batch.length);
      assert.equal(typeof times.book,'number');
    })});
    compareRecordWriteTimes(db);
  } else if (conditions) {
    console.log(
      JSON.stringify({
        rows: count,
        active: total,
        fields: fields.length,
        unit: 'ms',
        warmups: 3,
        samples: 20,
      })
    );
    benchmarkRecordConditions(reader);
  } else {
    const firstStart = performance.now();
    const cold = reader.readWindow({ query: byField, fieldIds, limit: 200 });
    assert(cold.kind === 'page' && cold.rows.length === 200);
    const firstFieldWindowMs = performance.now() - firstStart;
    console.log(
      JSON.stringify(
        {
          firstFieldWindowMs,
          rows: count,
          active: total,
          fields: fields.length,
          bytes: statSync(path).size,
          manualWindow: window(manual),
          fieldWindow: window(byField),
          count: time(() => assert.equal(reader.count(manual).total, total)),
          locate90: time(() =>
            assert.equal(reader.locate(manual, Math.floor(total * 0.9)).kind, 'located')
          ),
          indexComparison: compareRecordIndexes(path, fieldIds),
        },
        null,
        2
      )
    );
  }
} finally {
  db.close();
  rmSync(dir, { recursive: true, force: true });
}

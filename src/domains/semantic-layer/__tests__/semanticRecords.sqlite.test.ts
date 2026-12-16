import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDiagnosticOutputWorker } from '../../../infra/task-queue/diagnosticOutputWorker';
import {ACTION_LEDGER_SCHEMAS} from '../../action-ledger/infrastructure/sqlite/actionLedger.schema';
import { createWorkspaceWriteTransaction } from '../../../infra/sqlite/workspaceWriteTransaction';
import { withActionActor } from '../../action-ledger';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { generateKeyBetween } from 'fractional-indexing';
import { afterEach, expect, it } from 'vitest';
import type { SemanticRecordQuery, SemanticRecordWindowResult } from '@linnya/plugin-host-contract/backend/semanticRecords';
import { createSqliteRecordUniquePort, createRecordPositionMaintenance, createSqliteRecordCollection, createSqliteSemanticLayer, type SemanticDocumentPort } from '..';
import { createSqliteRecordPort } from '../infrastructure/sqlite/records/createSqliteRecordPort';
import { SEMANTIC_LAYER_SCHEMAS } from '../infrastructure/sqlite/semanticLayer.schema';

const databases: Database.Database[] = [];
afterEach(() => databases.splice(0).forEach(db => db.close()));
function arrange(trace?: (sql: string) => void) {
  const db = new Database(':memory:', {
    verbose: trace && (message => {
      assert(typeof message === 'string');
      trace(message);
    }),
  });
  databases.push(db);
  db.pragma('foreign_keys = ON');
  db.exec(`CREATE TABLE workspace_nodes(id TEXT PRIMARY KEY, projectId TEXT, nodeType TEXT, deletedAt INTEGER);
    CREATE TABLE conversations(conversation_id TEXT PRIMARY KEY);
    CREATE TABLE projects(id TEXT PRIMARY KEY);
    INSERT INTO projects VALUES ('p');
    INSERT INTO workspace_nodes VALUES ('book','p','collection',NULL), ('other','p','collection',NULL), ('note','p','note',NULL)`);
  for (const ddl of [...SEMANTIC_LAYER_SCHEMAS,...ACTION_LEDGER_SCHEMAS]) db.exec(ddl);
  const read = db.prepare<[string], NonNullable<ReturnType<SemanticDocumentPort['read']>>>('SELECT projectId,nodeType,deletedAt FROM workspace_nodes WHERE id=?');
  const documents = { read: (id: string) => read.get(id) ?? null };
  const layer = createSqliteSemanticLayer(db, documents);
  const access = { documents, acceptsRecords: (type: string) => type === 'collection' };
  const collection = createSqliteRecordCollection(db, 'p', access);
  const number = layer.defineProperty({ name: '价格', valueType: 'number' }).id;
  const label = layer.defineProperty({ name: '名称', valueType: 'text' }).id;
  const tag = layer.defineTag({ name: '样品', fields: [{ propertyId: number }, { propertyId: label }] }).id;
  const query = { containerId: 'book', sort: { kind: 'manual' } } as const;
  function add(position: string, value?: number) {
    const { id, revision } = collection.create('book', position);
    const write = { projectId: 'p', ref: { kind: 'record', id }, expectedRevision: revision } as const;
    const tagged = layer.tagObject(write, [tag]);
    return layer.setValues({ ...write, expectedRevision: tagged.revision }, { [label]: '样品名称', [number]: value });
  }
  return { db, layer, collection, number, label, query, add, access, tag };
}
function page(result: SemanticRecordWindowResult) {
  assert.equal(result.kind, 'page');
  return result;
}

it('按稳定身份双向翻窗、按当前标签投影；移动后新窗口重排，旧内容版本仍能提交', () => {
  const { db, collection, layer, query, number, label, tag, add } = arrange();
  const a = add('a0', 12), b = add('a0', 12), c = add('a1'), d = add('a2', 2);
  const ties = [a.ref.id, b.ref.id].sort();
  for (const direction of ['asc', 'desc'] as const) {
    const sorted: SemanticRecordQuery = { ...query, sort: { kind: 'field', fieldId: number, direction } };
    const request = { query: sorted, fieldIds: [number], limit: 2 };
    const head = page(collection.readWindow(request));
    assert(head.last);
    const tail = page(collection.readWindow({ ...request, start: { kind: 'after', cursor: head.last } }));
    assert(tail.first);
    expect(page(collection.readWindow({ ...request, start: { kind: 'last' } }))).toEqual(tail);
    expect(page(collection.readWindow({ ...request, start: { kind: 'before', cursor: tail.first } }))).toEqual(head);
    const rows = [...head.rows, ...tail.rows];
    expect(rows.map(row => row.id)).toEqual(direction === 'asc' ? [d.ref.id, ...ties, c.ref.id] : [...ties, d.ref.id, c.ref.id]);
    expect(rows.map(row => row.values)).toEqual((direction === 'asc' ? [2, 12, 12, null] : [12, 12, 2, null]).map(v => v === null ? {} : { [number]: v }));
  }
  const at = collection.locate(query, 3);
  assert(at.kind === 'located' && at.cursor);
  const request = { query, fieldIds: [label], limit: 2, start: { kind: 'at', cursor: at.cursor } } as const;
  expect(page(collection.readWindow(request)).rows[0].id).toBe(d.ref.id);
  const before = collection.count(query);
  collection.move(d.ref.id, d.revision, 'Zz');
  expect(collection.count(query)).toEqual({ total: 4, version: { ...before.version, orderRevision: before.version.orderRevision + 1 } });
  expect(collection.readWindow(request)).toEqual({ kind: 'repaginate' });
  const changed = layer.setValues({ projectId: 'p', ref: d.ref, expectedRevision: d.revision }, { [label]: '改名' });
  expect(changed.revision).toBe(d.revision + 1);
  layer.untagObject({ projectId: 'p', ref: d.ref, expectedRevision: changed.revision }, [tag]);
  expect(collection.count({ ...query, where: [{ kind: 'equals', fieldId: number, value: 2 }] }).total).toBe(0);
  expect(page(collection.readWindow({ query, fieldIds: [label], limit: 1 })).rows[0].values).toEqual({});
  db.prepare("UPDATE workspace_nodes SET projectId='elsewhere' WHERE id='book'").run();
  expect(collection.count(query).total).toBe(0);
  expect(() => collection.create('book')).toThrow();
});

it('只整理超长键所在的容器，保留同键顺序、内容和历史；清空容器会连带清掉记录', () => {
  const { db, collection, query, add, layer } = arrange();
  const a = add('a0'), b = add('a0');
  collection.create('other', 'z-custom');
  const last = collection.create('book', 'a1' + 'V'.repeat(63));
  const maintenance = createRecordPositionMaintenance(db);
  while (maintenance.step(50)) { /* 每次独立提交 */ }
  const rows = page(collection.readWindow({ query, fieldIds: [], limit: 20 })).rows;
  expect(rows.map(row => row.id)).toEqual([...[a.ref.id, b.ref.id].sort(), last.id]);
  expect(rows.every(row => row.positionKey.length <= 64)).toBe(true);
  expect(collection.create('book').revision).toBe(1);
  expect(page(collection.readWindow({ query: { ...query, containerId: 'other' }, fieldIds: [], limit: 1 })).rows[0].positionKey).toBe('z-custom');
  expect(layer.readObject('p', a.ref)).toEqual(a);
  expect(() => collection.create('note')).toThrow();
  db.exec("DELETE FROM workspace_nodes WHERE id='book'");
  expect(() => layer.readObject('p', a.ref)).toThrow();
  expect(db.prepare('SELECT count(*) AS n FROM semantic_object_versions WHERE record_id=?').get(a.ref.id)).toEqual({ n: 0 });
});

it('字段排序随另一写入口的编辑增量更新，改标签定义与回滚预览都能重新取得正确窗口', () => {
  const { db, layer, collection, number, label, query, add, tag } = arrange();
  const a = add('a0', 1), b = add('a1', 2);
  const request = { query: { ...query, sort: { kind: 'field', fieldId: number, direction: 'asc' } }, fieldIds: [number], limit: 2 } as const;
  const ids = () => page(collection.readWindow(request)).rows.map(r => r.id);
  expect(ids()).toEqual([a.ref.id, b.ref.id]);
  expect(() => db.transaction(() => {
    layer.setValues({ projectId: 'p', ref: b.ref, expectedRevision: b.revision }, { [number]: 0 });
    expect(ids()).toEqual([b.ref.id, a.ref.id]);
    throw new Error('取消预览');
  }).immediate()).toThrow('取消预览');
  expect(ids()).toEqual([a.ref.id, b.ref.id]);
  layer.setValues({ projectId: 'p', ref: b.ref, expectedRevision: b.revision }, { [number]: -1 });
  expect(ids()).toEqual([b.ref.id, a.ref.id]);
  const anchor = page(collection.readWindow(request)).first;
  assert(anchor);
  layer.setTagFields(tag, [{ propertyId: label }]);
  expect(collection.readWindow({ ...request, start: { kind: 'at', cursor: anchor } })).toEqual({ kind: 'repaginate' });
  expect(ids()).toEqual([a.ref.id, b.ref.id]);
  expect(page(collection.readWindow(request)).rows.map(r => r.values)).toEqual([{}, {}]);
});

it('在同一间隙连续插入一千次，整理后每个新身份仍在两个邻居之间', () => {
  const { db, collection, query } = arrange();
  const left = collection.create('book');
  const last = collection.create('book');
  const key = db.prepare<[string], { position_key: string }>('SELECT position_key FROM semantic_records WHERE id=?');
  let rightId = last.id;
  const inserted: string[] = [];
  const maintenance = createRecordPositionMaintenance(db);
  for (let i = 0; i < 1000; i++) {
    const leftKey = key.get(left.id), rightKey = key.get(rightId);
    assert(leftKey && rightKey);
    rightId = collection.create('book', generateKeyBetween(leftKey.position_key, rightKey.position_key)).id;
    inserted.push(rightId);
  }
  while (maintenance.step(50)) {
    expect(page(collection.readWindow({query,fieldIds:[],limit:1002})).rows.map(r=>r.id)).toEqual([left.id,...[...inserted].reverse(),last.id]);
  }
  const result = page(collection.readWindow({ query, fieldIds: [], limit: 1002 }));
  expect(result.version.orderRevision).toBeGreaterThan(0);
  expect(result.rows.every(row => row.positionKey.length <= 64 && row.revision === 1)).toBe(true);
  expect(result.rows.map(row => row.id)).toEqual([left.id, ...inserted.reverse(), last.id]);
});

it('领取从调用对话取身份并留下可恢复的版本，活跃时间只由同一对话每分钟更新', () => {
  const { db,access, collection, query } = arrange();
  let at = 1_000;
  const layer = createSqliteSemanticLayer(db,access.documents,{now:() => at});
  const row = collection.create('book');
  const ref = {kind:'record',id:row.id} as const;
  const write = {projectId:'p',ref,expectedRevision:row.revision};
  const call = (id: string, fn: () => void) => withActionActor({kind:'run',runId:'r',rootRunId:'r',parentRunId:null,conversationId:id,toolCallId:null},fn);
  const read = () => page(collection.readWindow({query,fieldIds:[],limit:1})).rows[0];
  expect(() => layer.setRecordClaim(write,true)).toThrow();
  call('session',() => layer.setRecordClaim(write,true));
  expect(read()).toMatchObject({revision:row.revision+1,claimedByConversationId:'session',lastActivityAt:at});
  call('session',() => { at+=59_999; expect(layer.touchRecordActivity('p',row.id)).toBe(false); });
  call('second',() => { at++; expect(layer.touchRecordActivity('p',row.id)).toBe(false); });
  call('session',() => expect(layer.touchRecordActivity('p',row.id)).toBe(true));
  expect(read()).toMatchObject({revision:row.revision+1,lastActivityAt:at});
  layer.setRecordClaim({...write,expectedRevision:read().revision},false);
  expect(read().claimedByConversationId).toBeNull();
  layer.restoreObject({...write,expectedRevision:read().revision},row.revision+1);
  expect(read()).toMatchObject({revision:row.revision+3,claimedByConversationId:'session'});
});

it('一千条来源共享一个目标，只改其中一条时目标版本保持，反查和筛选同步少一行', () => {
  const {db,layer,collection,query,tag,add} = arrange();
  const link = layer.defineTagProperty(tag,{name:'依据',valueType:'object_refs'});
  const target = collection.create('other');
  const ref = {kind:'record',id:target.id} as const;
  const joins = {kind:'relation',targets:[ref]} as const;
  const from = createWorkspaceWriteTransaction(db,() => Array.from({length:1000},() => {
    const row = add('a0');
    return layer.setValues({projectId:'p',ref:row.ref,expectedRevision:row.revision},{[link.id]:joins});
  }))();
  const selection = {...query,where:[{kind:'references',fieldId:link.id,target:ref}]} as const;
  expect(collection.count(selection).total).toBe(1000);
  const first = from[0];
  layer.setValues({projectId:'p',ref:first.ref,expectedRevision:first.revision},{[link.id]:null});
  expect(layer.readBacklinks('p',ref)).toHaveLength(999);
  expect(collection.count(selection).total).toBe(999);
  expect(layer.readObject('p',ref).revision).toBe(target.revision);
});

it('按 300 字段工作区实测，500 行批写共用定义快照且 200 行窗口一次读取来源', () => {
  const statements: string[] = [];
  const { db, layer, access, tag, number, query } = arrange(sql => statements.push(sql));
  let displayFields = [number];
  for (let table = 0; table < 20; table++) {
    const fields = Array.from({ length: 15 }, (_, column) => ({
      propertyId: layer.defineProperty({ name: `工作区字段 ${table}-${column}`, valueType: 'text', allowSimilar: true }).id,
    }));
    layer.defineTag({ name: `工作区标签 ${table}`, fields, allowSimilar: true });
    if (table === 0) {
      displayFields = [number, ...fields.slice(0, 14).map(field => field.propertyId)];
      layer.setTagFields(tag, displayFields.map(propertyId => ({ propertyId })));
    }
  }
  const records = createSqliteRecordPort(db, 'p', layer, { ...access, tagIds: () => [tag] });
  statements.length = 0;
  const started = performance.now();
  const receipt = records.writeBatch(Array.from({ length: 500 }, (_, i) => ({
    kind: 'create', containerId: query.containerId, positionKey: String(i).padStart(4, '0'),
    expectedRevision: 0, cells: Object.fromEntries(displayFields.map(field => [field, { value: field === number ? i : String(i) }])),
  })));
  assert(receipt.kind === 'written');
  const writeElapsed = performance.now() - started;
  const catalogReads = statements.filter(sql => /FROM semantic_properties\s+WHERE deleted_at IS NULL/i.test(sql)).length;
  expect(catalogReads).toBe(1);
  statements.length = 0;
  const ids = receipt.receipts.slice(300).map(row => row.id);
  expect(records.locateRow(query, ids[199], true)).toMatchObject({ kind: 'located', index: 499 });
  const sources = records.readCellSources(query.containerId, ids, displayFields);
  expect(sources.size).toBe(200);
  expect(sources.get(ids[0])?.size).toBe(15);
  expect(statements.filter(sql => sql.includes('SELECT s.record_id,s.field_id,s.source_json'))).toHaveLength(1);
  console.info(`500 行批写耗时 ${writeElapsed.toFixed(1)} ms，完整字段目录扫描 ${catalogReads} 次`);
});

it('改为文本后清除实际目标绑定，显式撤回才恢复；目标容器清除后释放专属标签', () => {
  const { db, layer } = arrange();
  const destination = layer.defineTag({ name: '受控目标' });
  db.prepare('INSERT INTO semantic_record_container_tags VALUES (?,?)').run('other', destination.id);
  const relation = layer.defineProperty({ name: '受控关系', valueType: 'object_refs', targetTagId: destination.id });
  layer.defineTag({ name: '来源表格标签', fields: [{ propertyId: relation.id }] });
  const convert = () => db.transaction(() => layer.changePropertyType(relation.id, 'text'))();
  const first = convert();
  expect(db.prepare('SELECT target_tag_id FROM semantic_field_metadata WHERE field_id=?').get(relation.id))
    .toEqual({ target_tag_id: null });
  layer.undoChange(first.id);
  expect(db.prepare('SELECT target_tag_id FROM semantic_field_metadata WHERE field_id=?').get(relation.id))
    .toEqual({ target_tag_id: destination.id });
  convert();
  db.prepare('DELETE FROM workspace_nodes WHERE id=?').run('other');
  expect(db.prepare('SELECT deleted_at FROM semantic_tags WHERE id=?').get(destination.id))
    .toEqual({ deleted_at: expect.any(Number) });
});

it('两条 SQLite 连接同时登记相同编号，只接受一条且未留下半条失败记录', async () => {
  const { db, tag, label } = arrange();
  createSqliteRecordUniquePort(db, 'book', () => {}).set(tag, label, { ignoreCase: false });
  const directory = await mkdtemp(join(tmpdir(), 'record-unique-'));
  const path = join(directory, 'records.sqlite');
  await db.backup(path);
  const workers = ['Ａ１２', 'A12'].map(value =>
    createDiagnosticOutputWorker(new URL('./fixtures/uniqueRecord.worker.cjs', import.meta.url), {
      workerData: { path, tag, field: label, value },
    })
  );
  try {
    await Promise.all(workers.map(worker => once(worker, 'message')));
    const writes = workers.map(worker => once(worker, 'message'));
    for (const worker of workers) worker.postMessage('write');
    expect((await Promise.all(writes)).map(([kind]) => kind).sort()).toEqual([
      'unique_conflict',
      'written',
    ]);
    const connection = new Database(path);
    try {
      expect(connection.prepare('SELECT count(*) AS count FROM semantic_records').get()).toEqual({
        count: 1,
      });
      expect(connection.pragma('foreign_key_check')).toEqual([]);
    } finally {
      connection.close();
    }
  } finally {
    await Promise.all(workers.map(worker => worker.terminate()));
    await rm(directory, { recursive: true, force: true });
  }
}, 30000);

it('同标签同字段在另一个容器仍能重复，直接改属性和恢复历史也不能绕过本容器的约束', () => {
  const { db, tag, label, access, layer } = arrange();
  const keys = createSqliteRecordUniquePort(db, 'book', () => {});
  keys.set(tag, label, { ignoreCase: false });
  const records = createSqliteRecordPort(db, 'p', layer, { ...access, tagIds: () => [tag] });
  function add(containerId: string, value: string) {
    const result = records.write({
      kind: 'create',
      containerId,
      expectedRevision: 0,
      positionKey: 'a0',
      cells: { [label]: { value } },
    });
    assert(result.kind === 'written');
    return result.receipt.id;
  }
  const id = add('book', 'A');
  add('other', 'A');
  add('other', 'A');
  const write = { projectId: 'p', ref: { kind: 'record' as const, id }, expectedRevision: 1 };
  layer.setValues(write, { [label]: 'B' });
  const owner = add('book', 'A');
  const current = { ...write, expectedRevision: 2 };
  expect(() => layer.setValues(current, { [label]: ' Ａ ' })).toThrow(owner);
  expect(() => layer.restoreObject(current, 1)).toThrow(owner);
  expect(records.read(id)).toMatchObject({ revision: 2, values: { [label]: 'B' } });
  expect(keys.lookup(label, ['A', 'B', '  '])).toMatchObject([
    { owner: { id: owner } },
    { owner: { id } },
    null,
  ]);
  const replay = () =>
    records.write(
      { kind: 'set', id, expectedRevision: 2, cells: { [label]: { value: 'A' } } },
      { idempotencyKey: 'collision' }
    );
  const failure = replay();
  expect(failure).toMatchObject({ kind: 'unique_conflict', conflictId: owner });
  keys.set(tag, label, null);
  expect(replay()).toEqual(failure);
});

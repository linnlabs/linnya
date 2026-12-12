import assert from 'node:assert/strict';
import { expect, it } from 'vitest';
import {
  readProjectSemanticObjectWindow,
  type SemanticObjectWindowRequest,
} from 'src/plugin-sdk/backend/semanticRecords';
import { adaptDocumentTypeBackendDatabase } from '../../../plugin-registry/documentTypeBackendDatabaseAdapter';
import { createProjectLifecycle } from 'src/domains/projects';
import { arrange } from './recordPortFixture';

it('同 ID 的文档和记录按可见字段混排；多标签去重、双向分页、跨表回写和移出项目共用原身份', () => {
  const f = arrange();
  const handle = adaptDocumentTypeBackendDatabase(f.db);
  const second = f.layer.defineTag({ name: '复核' }).id;
  const add = (containerId: string, price: number) => {
    const result = f.port.write({
      kind: 'create',
      containerId,
      expectedRevision: 0,
      positionKey: 'a0',
      cells: { [f.number]: { value: price } },
    });
    assert(result.kind === 'written');
    return result.receipt;
  };
  const a = add(f.containerId, 3);
  const b = add(f.otherContainerId, 8);
  const doc = f.workspace.createDocument(f.project, '访谈');
  // 两个种类的主键独立，真实旧库可以存在相同 ID。保留文档树及 VFS 身份并以该 ID 建一条来源记录。
  const container = f.containerId;
  f.db
    .prepare('INSERT INTO semantic_records(id,container_id,position_key) VALUES(?,?,?)')
    .run(doc, container, 'a1');
  f.layer.writeRecordValues(
    { projectId: f.project, ref: { kind: 'record', id: doc }, expectedRevision: 0 },
    { [f.number]: 5 },
    [f.tag, second]
  );
  const write = {
    projectId: f.project,
    ref: { kind: 'document', id: doc } as const,
    expectedRevision: 0,
  };
  const tagged = f.layer.tagObject(write, [f.tag, second]);
  f.layer.setValues({ ...write, expectedRevision: tagged.revision }, { [f.number]: 5 });
  const request: SemanticObjectWindowRequest = {
    tagIds: [second, f.tag],
    fieldIds: [f.number],
    where: [{ kind: 'gt', fieldId: f.number, value: 2 }],
    sort: [{ fieldId: f.number, direction: 'asc' }],
    limit: 2,
  };
  const read = (q: SemanticObjectWindowRequest = request) =>
    readProjectSemanticObjectWindow(handle, f.project, q);
  const first = read();
  assert(first.kind === 'page' && first.last);
  expect(first.rows.map(r => [r.object.kind, r.object.id, r.values[f.number]])).toEqual([
    ['record', a.id, 3],
    ['document', doc, 5],
  ]);
  const page = read({ ...request, start: { kind: 'after', cursor: first.last } });
  assert(page.kind === 'page' && page.first);
  expect(page.rows.map(r => [r.object.kind, r.object.id, r.values[f.number]])).toEqual([
    ['record', doc, 5],
    ['record', b.id, 8],
  ]);
  expect(read({ ...request, start: { kind: 'before', cursor: page.first } })).toEqual(first);
  const fromView = page.rows[1];
  expect(
    f.port.write({
      kind: 'set',
      id: fromView.object.id,
      expectedRevision: fromView.revision,
      cells: { [f.number]: { value: 4 } },
    }).kind
  ).toBe('written');
  expect(f.port.read(b.id)?.values[f.number]).toBe(4);
  expect(read({ ...request, start: { kind: 'after', cursor: first.last } })).toEqual({
    kind: 'stale_cursor',
  });
  const fresh = read();
  assert(fresh.kind === 'page' && fresh.last);
  const other = createProjectLifecycle(f.db).create({ name: '归档' });
  f.db.prepare('UPDATE workspace_nodes SET project_id=? WHERE id=?').run(other, f.otherContainerId);
  expect(read({ ...request, start: { kind: 'after', cursor: fresh.last } })).toEqual({
    kind: 'stale_cursor',
  });
  const moved = read({ ...request, limit: 10 });
  assert(moved.kind === 'page');
  expect(moved.rows.map(row => row.object.id)).not.toContain(b.id);
  expect(
    f.port.write({ kind: 'set', id: b.id, expectedRevision: fromView.revision + 1, cells: {} }).kind
  ).toBe('record_unavailable');
});

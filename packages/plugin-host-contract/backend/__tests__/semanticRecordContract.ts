import { defineRecordSubscriptionScenarios } from './semanticRecordSubscriptionContract.ts';
import { defineRecordQueryScenarios } from './semanticRecordQueryContract.ts';
import type { SemanticFieldPort } from '../semanticFields.ts';
import assert from 'node:assert/strict';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  SemanticRecordChange, SemanticRecordHistoryEntry, SemanticRecordObjectRef, SemanticRecordPort, SemanticRecordQuery, SemanticRecordWindowResult,
  SemanticRecordWriteResult,
} from '../semanticRecords.ts';

/** 两个空的活动容器、双方共用的文本/数值/关系字段，由每个实现通过自己的正式入口准备。 */
export interface SemanticRecordContractFixture {
  project: string;
  fields: SemanticFieldPort;
  port: SemanticRecordPort;
  containerId: string;
  otherContainerId: string;
  text: string;
  number: string;
  links: string;
}
function written(result: SemanticRecordWriteResult) {
  assert.equal(result.kind, 'written');
  return result.receipt;
}
function page(result: SemanticRecordWindowResult) {
  assert.equal(result.kind, 'page');
  return result;
}
const generated = { kind: 'generation', batchId: 'batch-one', inputRevision: 1, settingsRevision: 2, modelId: 'model-one' } as const;

export function defineSemanticRecordContract(name: string, arrange: () => SemanticRecordContractFixture) {
  describe(name, () => {
    let fixture: SemanticRecordContractFixture;
    let port: SemanticRecordPort;
    let query: SemanticRecordQuery;
    beforeEach(() => {
      fixture = arrange();
      port = fixture.port;
      query = { containerId: fixture.containerId, sort: { kind: 'manual' } };
    });
    defineRecordSubscriptionScenarios(() => fixture);
    defineRecordQueryScenarios(() => fixture);
    function create(positionKey: string, cells: Extract<SemanticRecordChange, { kind: 'create' }>['cells'] = {}, containerId = fixture.containerId) {
      return written(port.write({ kind: 'create', expectedRevision: 0, positionKey, cells, containerId }));
    }

    it('写入后在所属容器按投影读回，空窗和空字段都有确定含义', () => {
      const { text, number } = fixture;
      const row = create('a0', { [text]: { value: '样品' }, [number]: { value: 0 } });
      create('a0', {}, fixture.otherContainerId);
      const window = page(port.readWindow({ query, fieldIds: [number], limit: 20 }));
      expect(window.rows).toEqual([{ ...row, containerId: fixture.containerId, positionKey: 'a0', inTrash: false,
        claimedByConversationId: null, lastActivityAt: null, values: { [number]: 0 } }]);
      expect(port.count(query)).toEqual({ total: 1, version: window.version });
      expect(port.read(row.id)?.values).toEqual({ [text]: '样品', [number]: 0 });
      const filtered = { ...query, where: [{ kind: 'equals', fieldId: number, value: 3 }] } as const;
      expect(page(port.readWindow({ query: filtered, fieldIds: [], limit: 1 }))).toMatchObject({
        rows: [], first: null, last: null, hasPrevious: false, hasNext: false,
      });
    });

    it('陈旧版本不能覆盖新内容，来源和系统列受同一次写入保护', () => {
      const { text, number } = fixture;
      const row = create('a0', { [text]: { value: '甲', source: generated } });
      const set = { kind: 'set', id: row.id, expectedRevision: row.revision, cells: { [text]: { value: '乙' } } } as const;
      const updated = written(port.write(set));
      expect(updated.revision).toBe(row.revision + 1);
      expect(port.write({ ...set, cells: { [text]: { value: '丙', source: generated } } })).toEqual({
        kind: 'revision_conflict', id: row.id, currentRevision: updated.revision,
      });
      expect(port.write({ ...set, expectedRevision: updated.revision,
        cells: { [number]: { value: 3 }, claimedByConversationId: { value: 'other' } } })).toEqual({
        kind: 'readonly_system_field', fieldId: 'claimedByConversationId',
      });
      expect(port.read(row.id)).toMatchObject({ ...updated, claimedByConversationId: null, values: { [text]: '乙' } });
      expect(port.read(row.id)?.values).not.toHaveProperty(number);
      expect(port.readCellSource(row.id, text)).toMatchObject({ kind: 'user' });
    });

    it('行被别人改出当前筛选后，凭行 ID 取得当前值和版本，再提交自己的编辑', () => {
      const { text, number } = fixture;
      const row = create('a0', { [text]: { value: '待复核' }, [number]: { value: 3 } });
      const filtered: SemanticRecordQuery = { ...query, where: [{ kind: 'equals', fieldId: text, value: '待复核' }] };
      const window = page(port.readWindow({ query: filtered, limit: 1, fieldIds: [number] }));
      assert(window.first);
      const edit = { kind: 'set', id: window.rows[0].id, expectedRevision: window.rows[0].revision } as const;
      const other = written(port.write({ ...edit, cells: { [text]: { value: '已归档' } } }));
      const cells = { [number]: { value: 5 } };
      expect(port.write({ ...edit, cells })).toEqual({ kind: 'revision_conflict', id: row.id, currentRevision: other.revision });
      expect(page(port.readWindow({ query: filtered, limit: 1, fieldIds: [number] })).rows).toEqual([]);
      const current = port.read(edit.id);
      assert(current);
      expect(current).toMatchObject({ ...other, values: { [text]: '已归档', [number]: 3 } });
      const merged = written(port.write({ ...edit, expectedRevision: current.revision, cells }));
      expect(port.read(edit.id)).toMatchObject({ ...merged, values: { [text]: '已归档', [number]: 5 } });
    });

    it('在写前核对其他对象版本和跨容器查询计数，指出失败断言', () => {
      const { text, links, otherContainerId } = fixture;
      const output: SemanticRecordObjectRef = { kind: 'document', id: fixture.containerId };
      const first = create('a0', { [text]: { value: 'open' }, [links]: { value: { kind: 'relation', targets: [output] } } }, otherContainerId);
      const second = create('a1');
      const change = { kind: 'set', id: second.id, expectedRevision: second.revision, cells: { [text]: { value: 'open' } } } as const;
      const object = { kind: 'object_revision', object: { kind: 'record', id: first.id }, expectedRevision: first.revision } as const;
      const count = { kind: 'query_count', query: { where: [
        { kind: 'equals', fieldId: text, value: 'open' }, { kind: 'references', fieldId: links, target: output },
      ] }, expectedCount: 0 } as const;
      expect(port.write(change, { assertions: [object, count] })).toEqual({ kind: 'assertion_failed', assertionIndex: 1, actual: 1 });
      const released = written(port.write({ kind: 'set', id: first.id, expectedRevision: first.revision, cells: { [text]: { value: 'closed' } } }));
      expect(port.write(change, { assertions: [object, count] })).toEqual({ kind: 'assertion_failed', assertionIndex: 0, actual: released.revision });
      expect(port.read(second.id)).toMatchObject({ revision: second.revision, values: {} });
      expect(port.readCellSource(second.id, text)).toBeNull();
      written(port.write(change, { assertions: [{ ...object, expectedRevision: released.revision }, count] }));
    });

    it('同一意图重送交还原回执，即使之后又编辑了该行；换负载拒绝', () => {
      const options = { idempotencyKey: 'create-once' };
      const { text, number } = fixture;
      const createRow = { kind: 'create', expectedRevision: 0, positionKey: 'a0', containerId: fixture.containerId,
        cells: { [text]: { value: '甲' }, [number]: { value: 0 } } } as const;
      const first = written(port.write(createRow, options));
      const edit = written(port.write({ kind: 'set', id: first.id, expectedRevision: first.revision, cells: { [text]: { value: '乙' } } }));
      expect(written(port.write({ ...createRow, cells: { [number]: { value: 0 }, [text]: { value: '甲' } } }, options))).toEqual(first);
      expect(port.write({ ...createRow, positionKey: 'a1' }, options)).toEqual({ kind: 'idempotency_conflict' });
      expect(port.read(first.id)?.revision).toBe(edit.revision);
      expect(port.count(query).total).toBe(1);
    });

    it('失败回执也能重放，重送不会在条件改变后意外提交', () => {
      const options = { idempotencyKey: 'after-review', assertions: [
        { kind: 'query_count', query: { containerId: query.containerId }, expectedCount: 1 },
      ] } as const;
      const change = { kind: 'create', expectedRevision: 0, positionKey: 'a1', containerId: query.containerId, cells: {} } as const;
      const rejected = port.write(change, options);
      expect(rejected).toEqual({ kind: 'assertion_failed', assertionIndex: 0, actual: 0 });
      create('a0');
      expect(port.write(change, options)).toEqual(rejected);
      expect(port.count(query).total).toBe(1);
      written(port.write(change, { ...options, idempotencyKey: 'reviewed-again' }));
      expect(port.count(query).total).toBe(2);
    });

    it('关系保留顺序，可反查来源；目标回收后标记、恢复后复原', () => {
      const { links, text } = fixture;
      const dest = create('a1', {}, fixture.otherContainerId);
      const target = { kind: 'record', id: dest.id } as const;
      const document = { kind: 'document', id: fixture.containerId } as const;
      const from = create('a0', { [links]: { value: { kind: 'relation', targets: [document, target] } } });
      expect(port.readBacklinks(target)).toEqual([{ id: from.id, fieldId: links }]);
      expect(port.readBacklinks(document)).toEqual([{ id: from.id, fieldId: links }]);
      expect(port.read(dest.id)?.revision).toBe(dest.revision);
      const trashed = written(port.write({ kind: 'trash', id: target.id, expectedRevision: dest.revision }));
      expect(port.readTargets(from.id, links)).toEqual([{ target: document, state: 'active' }, { target, state: 'in_trash' }]);
      expect(port.write({ kind: 'set', id: from.id, expectedRevision: from.revision, cells: {
        [text]: { value: 'attempt' }, [links]: { value: { kind: 'relation', targets: [target] } },
      } })).toEqual({ kind: 'target_unavailable', fieldId: links, target });
      expect(port.read(from.id)?.revision).toBe(from.revision);
      written(port.write({ kind: 'restore', id: target.id, expectedRevision: trashed.revision }));
      expect(port.readTargets(from.id, links)).toEqual([{ target: document, state: 'active' }, { target, state: 'active' }]);
      written(port.write({ kind: 'set', id: from.id, expectedRevision: from.revision, cells: { [links]: { value: null } } }));
      expect(port.readBacklinks(target)).toEqual([]);
    });

    it('拖动后旧窗口和远跳锚点失效，拖动前的内容版本仍可保存', () => {
      const first = create('a0');
      const last = create('a1');
      const request = { query, fieldIds: [], limit: 1 };
      const before = page(port.readWindow(request));
      const location = port.locate(query, 1);
      assert.equal(location.kind, 'located');
      assert(location.cursor && before.last);
      expect(page(port.readWindow({ ...request, start: { kind: 'at', cursor: location.cursor } })).rows[0].id).toBe(last.id);
      expect(written(port.write({ kind: 'move', id: last.id, expectedRevision: last.revision, positionKey: 'Zz' }))).toEqual(last);
      expect(port.readWindow({ ...request, start: { kind: 'after', cursor: before.last } })).toEqual({ kind: 'repaginate' });
      expect(port.readWindow({ ...request, start: { kind: 'at', cursor: location.cursor } })).toEqual({ kind: 'repaginate' });
      const after = page(port.readWindow({ ...request, limit: 2 }));
      expect(after.rows.map(row => row.id)).toEqual([last.id, first.id]);
      expect(after.version.orderRevision).toBeGreaterThan(before.version.orderRevision);
      written(port.write({ kind: 'set', id: last.id, expectedRevision: last.revision, cells: { [fixture.text]: { value: 'done' } } }));
    });

    it('按字段正反向翻窗处理并列、空值、不同查询和会移动排序位置的编辑', () => {
      const fieldId = fixture.number;
      const equal = [create('a0', { [fieldId]: { value: 9 } }), create('a0', { [fieldId]: { value: 9 } })];
      const empty = create('a1');
      const low = create('a2', { [fieldId]: { value: 2 } });
      const fieldQuery = { ...query, sort: { kind: 'field', fieldId, direction: 'desc' } } as const;
      const request = { query: fieldQuery, fieldIds: [], limit: 2 };
      const head = page(port.readWindow(request));
      expect(head.rows.map(row => row.id)).toEqual(equal.map(row => row.id).sort());
      assert(head.last);
      const tail = page(port.readWindow({ ...request, start: { kind: 'after', cursor: head.last } }));
      expect(tail.rows.map(row => row.id)).toEqual([low.id, empty.id]);
      expect(tail.hasNext).toBe(false);
      expect(page(port.readWindow({ ...request, start: { kind: 'last' } }))).toEqual(tail);
      assert(tail.first);
      expect(page(port.readWindow({ ...request, start: { kind: 'before', cursor: tail.first } }))).toEqual(head);
      expect(port.readWindow({ ...request, query, start: { kind: 'after', cursor: head.last } })).toEqual({ kind: 'repaginate' });
      expect(port.locate(fieldQuery, 4)).toMatchObject({ kind: 'located', cursor: null });
      written(port.write({ kind: 'set', id: low.id, expectedRevision: low.revision, cells: { [fieldId]: { value: 11 } } }));
      expect(port.readWindow({ ...request, start: { kind: 'after', cursor: head.last } })).toEqual({ kind: 'repaginate' });
    });

    it('批末冲突回滚前面的值、来源、版本和顺序水位；成功批可以整体重放', () => {
      const first = create('a0');
      const second = create('a1');
      const { text } = fixture;
      const changes: SemanticRecordChange[] = [
        { kind: 'move', id: first.id, expectedRevision: first.revision, positionKey: 'a2' },
        { kind: 'set', id: first.id, expectedRevision: first.revision, cells: { [text]: { value: 'new', source: generated } } },
        { kind: 'trash', id: second.id, expectedRevision: second.revision - 1 },
      ];
      const before = page(port.readWindow({ query, fieldIds: [text], limit: 5 }));
      expect(port.writeBatch(changes)).toEqual({ kind: 'rejected', changeIndex: 2, failure: {
        kind: 'revision_conflict', id: second.id, currentRevision: second.revision,
      } });
      expect(page(port.readWindow({ query, fieldIds: [text], limit: 5 }))).toEqual(before);
      expect(port.readCellSource(first.id, text)).toBeNull();
      const valid = changes.slice(0, 2);
      const options = { idempotencyKey: 'batch-once' };
      const result = port.writeBatch(valid, options);
      expect(result).toEqual({ kind: 'written', receipts: [first, { id: first.id, revision: first.revision + 1 }] });
      expect(port.writeBatch(valid, options)).toEqual(result);
      expect(port.readCellSource(first.id, text)).toMatchObject(generated);
    });

    it('同值接管来源只更新时间，幂等重放保留原写入时刻', () => {
      const clock = vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);
      try {
        const { text } = fixture;
        const row = create('a0', { [text]: { value: '原值', source: generated } });
        expect(port.readCellSource(row.id, text)).toEqual({ ...generated, writtenAt: Date.now() });
        const patch = { kind: 'set', id: row.id, expectedRevision: row.revision, cells: { [text]: { value: '原值' } } } as const;
        const forged = { ...generated, writtenAt: 1 };
        expect(port.write({ ...patch, cells: { [text]: { value: '伪造时间', source: forged } } })).toEqual({ kind: 'invalid_cell', fieldId: text });
        const at = Date.now() + 60_000;
        clock.mockReturnValue(at);
        const key = { idempotencyKey: 'take-over' };
        expect(written(port.write(patch, key))).toEqual(row);
        clock.mockReturnValue(at + 60_000);
        expect(written(port.write(patch, key))).toEqual(row);
        expect(port.readCellSource(row.id, text)).toEqual({ kind: 'user', writtenAt: at });
      } finally { clock.mockRestore(); }
    });

    it('原子批接受 500 行，501 行整批拒绝', () => {
      const changes = Array.from({ length: 500 }, (_, i) => ({ kind: 'create', expectedRevision: 0,
        positionKey: `a${i}`, containerId: fixture.containerId, cells: {} } as const));
      expect(port.writeBatch([...changes, changes[0]])).toEqual({ kind: 'rejected', changeIndex: null, failure: { kind: 'invalid_batch_size' } });
      expect(port.count(query).total).toBe(0);
      expect(port.writeBatch(changes).kind).toBe('written');
      expect(port.count(query).total).toBe(500);
    });

    it('来源可随同值替换而不占版本；回收与恢复保留位置、值和当前来源', () => {
      const { text } = fixture;
      const first = create('a0', { [text]: { value: 'draft', source: generated } });
      const last = create('a1');
      expect(port.readCellSource(first.id, text)).toMatchObject(generated);
      const set = { kind: 'set', id: first.id, expectedRevision: first.revision } as const;
      expect(written(port.write({ ...set, cells: { [text]: { value: 'draft' } } }))).toEqual(first);
      expect(port.readCellSource(first.id, text)).toMatchObject({ kind: 'user' });
      const failure = port.write({ ...set, cells: { [text]: { value: 'discard', source: { ...generated, batchId: '字'.repeat(2048) } } } });
      expect(failure).toEqual({ kind: 'source_too_large', fieldId: text });
      const trashed = written(port.write({ kind: 'trash', id: first.id, expectedRevision: first.revision }));
      expect(port.read(first.id)?.inTrash).toBe(true);
      expect(port.count(query).total).toBe(1);
      expect(port.write({ ...set, expectedRevision: trashed.revision, cells: {} })).toEqual({ kind: 'record_unavailable', id: first.id });
      const restored = written(port.write({ kind: 'restore', id: first.id, expectedRevision: trashed.revision }));
      expect(restored.revision).toBeGreaterThan(trashed.revision);
      expect(port.read(first.id)).toMatchObject({ ...restored, positionKey: 'a0', inTrash: false, values: { [text]: 'draft' } });
      expect(port.readCellSource(first.id, text)).toMatchObject({ kind: 'user' });
      expect(page(port.readWindow({ query, fieldIds: [], limit: 2 })).rows.map(row => row.id)).toEqual([first.id, last.id]);
    });

    it('改动记录倒序列出谁改了哪列、从什么改成什么；移动不入记录，回收恢复不算改值', () => {
      const { text, number } = fixture;
      const row = create('a0', { [text]: { value: '甲' } });
      const blank = create('a1');
      const edited = written(port.write({ kind: 'set', id: row.id, expectedRevision: row.revision,
        cells: { [text]: { value: '乙' }, [number]: { value: 3 } } }));
      const moved = written(port.write({ kind: 'move', id: row.id, expectedRevision: edited.revision, positionKey: 'a2' }));
      const changedAt = port.readValuesChangedAt([row.id, blank.id]);
      const trashed = written(port.write({ kind: 'trash', id: row.id, expectedRevision: moved.revision }));
      written(port.write({ kind: 'restore', id: row.id, expectedRevision: trashed.revision }));
      // 分页取完：每页按 before 接着往旧翻，直到 nextBefore 为空。
      const entries: SemanticRecordHistoryEntry[] = [];
      for (let before: number | undefined; ;) {
        const next = port.readHistory(row.id, { limit: 2, before });
        entries.push(...next.entries);
        if (next.nextBefore === null) break;
        before = next.nextBefore;
      }
      expect(entries.map(entry => entry.action)).toEqual(['restore', 'trash', 'set_props', 'create']);
      expect(entries.map(entry => entry.entryId)).toEqual([...entries.map(entry => entry.entryId)].sort((a, b) => b - a));
      expect(entries[0]).toMatchObject({ fieldIds: [], actor: { kind: 'user' } });
      expect(new Set(entries[2].fieldIds)).toEqual(new Set([text, number]));
      expect(entries[2].changes).toEqual(expect.arrayContaining([
        { fieldId: text, before: '甲', after: '乙' }, { fieldId: number, before: null, after: 3 },
      ]));
      expect(entries[3].changes).toEqual([{ fieldId: text, before: null, after: '甲' }]);
      // 只有真改过值的行有时刻；回收恢复之后最后改值时刻不变。
      expect([...changedAt.keys()]).toEqual([row.id]);
      expect(port.readValuesChangedAt([row.id, blank.id])).toEqual(changedAt);
      expect(port.readHistory('missing', { limit: 5 })).toEqual({ entries: [], nextBefore: null });
    });
  });
}

export function defineDocumentRecordTagContract(name: string, arrange: () => {
  port: SemanticRecordPort;
  first: string;
  second: string;
  manual: string;
  fields(tagId: string): SemanticFieldPort;
}) {
  it(`${name}：批量读取容器最后写入，来源单改可见，失败批与重放保留原时刻`, async () => {
    const {port,first,second,fields} = arrange();
    const tag = port.readOwnedTagId(first);
    assert(tag);
    const field = fields(tag).create({name:'说明',valueType:'text'}).id;
    const times = () => port.readLastWrittenAt([first,second,'missing',first]);
    expect(times()).toEqual({[first]:null,[second]:null});
    const {id,revision} = written(port.write({kind:'create',containerId:first,expectedRevision:0,positionKey:'a0',cells:{[field]:{value:'甲'}}}));
    const before = times()[first];
    assert.ok(typeof before === 'number');
    await new Promise(resolve => setTimeout(resolve,10));
    const change = {kind:'set',id,expectedRevision:revision,cells:{[field]:{value:'甲',source:generated}}} as const;
    expect(port.writeBatch([change,{...change,expectedRevision:0}]).kind).toBe('rejected');
    expect(times()[first]).toBe(before);
    const intent = {idempotencyKey:'attribution'};
    expect(written(port.write(change,intent)).revision).toBe(revision);
    const after = times()[first];
    expect(after).toBeGreaterThan(before);
    await new Promise(resolve => setTimeout(resolve,10));
    written(port.write(change,intent));
    expect(times()).toEqual({[first]:after,[second]:null});
    expect(port.readLastWrittenAt([tag],'owned_tag')).toEqual({[tag]:after});
  });
  it(`${name}：两个新文档各自能立即建第一列，普通容器不取得专属标签`, () => {
    const {port, first, second, manual, fields} = arrange();
    const tag = port.readOwnedTagId(first);
    assert(tag);
    const otherTag = port.readOwnedTagId(second);
    assert(otherTag && otherTag !== tag);
    expect(port.readOwnedTagId(manual)).toBeNull();
    const field = fields(tag).create({name:'检验结果',valueType:'text'});
    const create = {kind:'create', expectedRevision:0, positionKey:'a0',cells:{[field.id]:{value:'待检'}}} as const;
    const result = written(port.write({...create,containerId:first}));
    expect(port.read(result.id)?.values).toEqual({[field.id]:'待检'});
    expect(port.write({...create,containerId:second})).toMatchObject({kind:'invalid_cell',fieldId:field.id});
  });
  it(`${name}：专属标签分别管理同名字段，重名和相近名称只与本标签成员比较`, () => {
    const { port, first, second, fields } = arrange();
    const firstTag = port.readOwnedTagId(first), secondTag = port.readOwnedTagId(second);
    assert(firstTag && secondTag);
    const left = fields(firstTag), right = fields(secondTag);
    const text = (name: string) => ({ name, valueType: 'text' as const });
    const leftStatus = left.create(text('状态')).id;
    const note = right.create(text('状态说明'));
    expect(() => right.create(text('状态'))).toThrow(expect.objectContaining({
      code: 'similar_name', details: { candidates: [{ id: note.id, name: note.name }] },
    }));
    const rightStatus = right.create({ ...text('状态'), allowSimilar: true }).id;
    expect(leftStatus).not.toBe(rightStatus);
    expect(() => left.create({ ...text(' 状态 '), allowSimilar: true })).toThrow(expect.objectContaining({ code: 'name_conflict' }));
    expect(() => right.rename(note.id, '状态', true)).toThrow(expect.objectContaining({ code: 'name_conflict' }));
    expect(() => right.rename(note.id, '当前状态')).toThrow(expect.objectContaining({ code: 'similar_name' }));

    const add = (containerId: string, field: string, value: string) => written(port.write({ kind: 'create',
      containerId, expectedRevision: 0, positionKey: 'a0', cells: { [field]: { value } } }));
    const a = add(first, leftStatus, '待审'), b = add(second, rightStatus, '已审');
    const rename = left.rename(leftStatus, note.name);
    expect(left.list().map(f => f.name)).toEqual(['状态说明']);
    left.undo(rename.changeId);
    expect(left.list().map(f => f.name)).toEqual(['状态']);
    expect(right.list().map(f => f.name)).toEqual(['状态说明', '状态']);
    expect(port.read(a.id)?.values).toEqual({ [leftStatus]: '待审' });
    expect(port.read(b.id)?.values).toEqual({ [rightStatus]: '已审' });
  });
}

export { defineDocumentRecordCopyContract } from './documentRecordCopyContract.ts';
export { defineRecordSystemFieldContract } from './recordSystemFieldContract.ts';

export { defineRecordClaimContract } from './semanticRecordClaimContract.ts';
export { defineProjectAgentDirectoryContract } from './projectAgentDirectoryContract.ts';
export { defineProjectAssetNamesContract } from './projectAssetNamesContract.ts';
export { defineRecordClaimRevocationContract } from './recordClaimRevocationContract.ts';

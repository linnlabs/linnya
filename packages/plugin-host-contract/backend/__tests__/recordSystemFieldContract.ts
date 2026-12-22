import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SemanticFieldPort } from '../semanticFields.ts';
import type { SemanticRecordChange, SemanticRecordPort, SemanticRecordWindowRequest, SemanticRecordWriteResult } from '../semanticRecords.ts';

export interface RecordSystemFieldFixture {
  port: SemanticRecordPort;
  /** 容器带有自己的专属标签，另有一个别的容器可作关系目标。 */
  containerId: string;
  otherContainerId: string;
  fields(tag: string): SemanticFieldPort;
  duplicate(source: string): Promise<{ documentId: string; fieldIds: Readonly<Record<string, string>> }>;
  /** 应用内运行（执行者为 `reviewer`）和外部命令行分别走各自的正式绑定。 */
  as<T>(who: 'agent' | 'external', operation: () => T): T;
}

type Cells = Extract<SemanticRecordChange, { kind: 'create' }>['cells'];
const user = { kind: 'actor', actor: { kind: 'user', id: 'local' } };
const reviewer = { kind: 'actor', actor: { kind: 'agent', id: 'reviewer' } };
const outside = { kind: 'actor', actor: { kind: 'external' } };

function written(result: SemanticRecordWriteResult) {
  assert.equal(result.kind, 'written');
  return result.receipt;
}

export function defineRecordSystemFieldContract(name: string, arrange: () => RecordSystemFieldFixture) {
  describe(name, () => {
    const start = Date.UTC(2026, 0, 5, 9);
    let fixture: RecordSystemFieldFixture;
    let port: SemanticRecordPort;
    let definitions: SemanticFieldPort;
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'], now: start });
      fixture = arrange();
      port = fixture.port;
      const tag = port.readOwnedTagId(fixture.containerId);
      assert(tag);
      definitions = fixture.fields(tag);
    });
    afterEach(() => { vi.useRealTimers(); });

    /** 走到第几分钟，返回那一刻的 ISO 串。 */
    function minute(value: number) {
      const at = start + value * 60_000;
      vi.setSystemTime(at);
      return new Date(at).toISOString();
    }
    function systemColumns() {
      return {
        created: definitions.create({ name: '创建时间', valueType: 'datetime', generated: 'created_time' }).id,
        modified: definitions.create({ name: '修改时间', valueType: 'datetime', generated: 'modified_time' }).id,
        editor: definitions.create({ name: '修改人', valueType: 'actor', generated: 'modified_by' }).id,
      };
    }
    function create(cells: Cells = {}, containerId = fixture.containerId, positionKey = 'a0') {
      return written(port.write({ kind: 'create', expectedRevision: 0, containerId, positionKey, cells })).id;
    }
    function read(id: string) {
      const row = port.read(id);
      assert(row);
      return row;
    }
    function set(id: string, cells: Cells) {
      return written(port.write({ kind: 'set', id, expectedRevision: read(id).revision, cells }));
    }
    function values(id: string, columns: ReturnType<typeof systemColumns>) {
      const row = read(id);
      return [row.values[columns.created], row.values[columns.modified], row.values[columns.editor]];
    }

    it('新增时写三列，之后只有内容真的变了才更新修改时间和修改人', () => {
      const text = definitions.create({ name: '品名', valueType: 'text' }).id;
      const columns = systemColumns();
      const born = minute(1);
      const id = fixture.as('agent', () => create({ [text]: { value: '甲' } }));
      expect(values(id, columns)).toEqual([born, born, reviewer]);

      const edited = minute(2);
      set(id, { [text]: { value: '乙' } });
      expect(values(id, columns)).toEqual([born, edited, user]);
      minute(3);
      set(id, { [text]: { value: '乙', source: { kind: 'generation', batchId: 'b', inputRevision: 1, settingsRevision: 1, modelId: 'm' } } });
      expect(values(id, columns)).toEqual([born, edited, user]);

      const cleared = minute(4);
      fixture.as('external', () => port.writeBatch([
        { kind: 'set', id, expectedRevision: read(id).revision, cells: { [text]: { value: null } } },
      ]));
      expect(values(id, columns)).toEqual([born, cleared, outside]);
    });

    it('移动、领取、回收恢复、被引用和结构改动都不算修改', () => {
      const text = definitions.create({ name: '品名', valueType: 'text' }).id;
      const status = definitions.create({ name: '状态', valueType: 'select', options: [{ name: '待办' }, { name: '完成' }] });
      const links = definitions.create({ name: '参照', valueType: 'object_refs' }).id;
      const columns = systemColumns();
      const id = create({ [text]: { value: '12' }, [status.id]: { value: status.options[0].id } });
      const before = values(id, columns);

      minute(1);
      written(port.write({ kind: 'move', id, positionKey: 'b0', expectedRevision: read(id).revision }));
      const conversation = fixture.as('agent', () => port.write({ kind: 'claim', id, expectedRevision: read(id).revision }));
      written(conversation);
      fixture.as('agent', () => written(port.write({ kind: 'release', id, expectedRevision: read(id).revision })));
      const trashed = written(port.write({ kind: 'trash', id, expectedRevision: read(id).revision }));
      written(port.write({ kind: 'restore', id, expectedRevision: trashed.revision }));
      create({ [links]: { value: { kind: 'relation', targets: [{ kind: 'record', id }] } } });
      definitions.rename(text, '名称');
      definitions.updateOptions(status.id, [{ id: status.options[1].id, name: '已完成' }]);
      const preview = definitions.previewType(text, 'number');
      expect(definitions.confirmType(text, 'number', preview)).toMatchObject({ kind: 'changed' });
      expect(read(id).values[text]).toBe(12);
      expect(values(id, columns)).toEqual(before);
    });

    it('给已有的行补值：创建取新建那一刻，修改取最近一次改内容的时间和执行者，回收站里的行也有值', () => {
      const text = definitions.create({ name: '品名', valueType: 'text' }).id;
      const born = minute(1);
      const edited = create({ [text]: { value: '甲' } });
      const trashed = fixture.as('external', () => create());
      const changed = minute(2);
      fixture.as('agent', () => set(edited, { [text]: { value: '乙' } }));
      minute(3);
      set(edited, { [text]: { value: '乙' } });
      const receipt = written(port.write({ kind: 'trash', id: trashed, expectedRevision: read(trashed).revision }));
      const history = port.readHistory(edited, { limit: 20 });

      minute(4);
      const columns = systemColumns();
      expect(values(edited, columns)).toEqual([born, changed, reviewer]);
      written(port.write({ kind: 'restore', id: trashed, expectedRevision: receipt.revision + 3 }));
      expect(values(trashed, columns)).toEqual([born, born, outside]);
      expect(port.readHistory(edited, { limit: 20 })).toEqual(history);
    });

    it('删列期间照常维护，撤回删列后是最新的值；人和插件都写不进去，也不能改型或加唯一约束', () => {
      const text = definitions.create({ name: '品名', valueType: 'text' }).id;
      const columns = systemColumns();
      const id = create({ [text]: { value: '甲' } });
      const [born] = values(id, columns);
      const removed = definitions.remove(columns.modified);
      const changed = minute(1);
      set(id, { [text]: { value: '乙' } });
      const late = create();
      definitions.undo(removed.changeId);
      expect(values(id, columns)).toEqual([born, changed, user]);
      expect(values(late, columns)).toEqual([changed, changed, user]);

      for (const field of Object.values(columns)) {
        expect(port.write({ kind: 'set', id, expectedRevision: read(id).revision, cells: { [field]: { value: null }, [text]: { value: '丙' } } }))
          .toEqual({ kind: 'readonly_system_field', fieldId: field });
        expect(() => definitions.previewType(field, 'text')).toThrow();
      }
      expect(read(id).values[text]).toBe('乙');
    });

    it('改动记录和每格来源里没有系统列', () => {
      const text = definitions.create({ name: '品名', valueType: 'text' }).id;
      const columns = systemColumns();
      const number = definitions.create({ name: '编号', valueType: 'number', generated: 'sequence' }).id;
      const id = create({ [text]: { value: '甲' } });
      minute(1);
      fixture.as('agent', () => set(id, { [text]: { value: '乙' } }));
      const entries = port.readHistory(id, { limit: 20 }).entries;
      expect(entries.map(entry => [entry.fieldIds, entry.changes?.map(change => change.fieldId)])).toEqual([[[text], [text]], [[text], [text]]]);
      for (const field of [...Object.values(columns), number]) expect(port.readCellSource(id, field)).toBeNull();
    });

    it('复制普通列算修改过有内容的行；复制系统列得到同一种列，值按规则重新补', () => {
      const text = definitions.create({ name: '品名', valueType: 'text' }).id;
      const columns = systemColumns();
      const filled = create({ [text]: { value: '甲' } });
      const empty = create();
      const untouched = values(empty, columns);
      const tagId = port.readOwnedTagId(fixture.containerId);
      assert(tagId);
      const copied = minute(1);
      const request = { containerId: fixture.containerId, tagId, allowSimilar: true };
      const copy = fixture.as('agent', () => port.duplicateField({ ...request, fieldId: text, name: '品名副本' }));
      expect(read(filled).values[copy]).toBe('甲');
      expect(values(filled, columns).slice(1)).toEqual([copied, reviewer]);
      expect(values(empty, columns)).toEqual(untouched);

      minute(2);
      const twin = port.duplicateField({ ...request, fieldId: columns.modified, name: '修改时间副本' });
      expect(definitions.list().find(field => field.id === twin)).toMatchObject({ generated: 'modified_time', valueType: 'datetime' });
      expect(read(filled).values[twin]).toBe(copied);
      const last = minute(3);
      set(filled, { [text]: { value: '丙' } });
      expect([read(filled).values[twin], read(filled).values[columns.modified]]).toEqual([last, last]);
    });

    it('整表副本的行按复制时刻和复制者记，原表不变，副本之后照常维护', async () => {
      const text = definitions.create({ name: '品名', valueType: 'text' }).id;
      const columns = systemColumns();
      const id = fixture.as('external', () => create({ [text]: { value: '甲' } }));
      const original = values(id, columns);
      const copiedAt = minute(1);
      const { documentId, fieldIds } = await fixture.duplicate(fixture.containerId);
      const window = port.readWindow({ query: { containerId: documentId, sort: { kind: 'manual' } }, fieldIds: Object.values(fieldIds), limit: 10 });
      assert(window.kind === 'page');
      const [row] = window.rows;
      const copies = { created: fieldIds[columns.created], modified: fieldIds[columns.modified], editor: fieldIds[columns.editor] };
      expect(values(row.id, copies)).toEqual([copiedAt, copiedAt, user]);
      expect(values(id, columns)).toEqual(original);
      const changed = minute(2);
      fixture.as('agent', () => set(row.id, { [fieldIds[text]]: { value: '乙' } }));
      expect(values(row.id, copies)).toEqual([copiedAt, changed, reviewer]);
    });

    it('按修改时间排序翻页不漏不重，时间条件能筛出刚改过的行', () => {
      const text = definitions.create({ name: '品名', valueType: 'text' }).id;
      const columns = systemColumns();
      const ids = [0, 1, 2, 3, 4].map(index => create({ [text]: { value: String(index) } }, fixture.containerId, `a${index}`));
      const order = [3, 0, 4, 1, 2];
      const times = order.map((row, index) => {
        const at = minute(index + 1);
        set(ids[row], { [text]: { value: `改${index}` } });
        return at;
      });
      const query = { containerId: fixture.containerId, sort: { kind: 'field', fieldId: columns.modified, direction: 'desc' } } as const;
      const seen: string[] = [];
      let start: SemanticRecordWindowRequest['start'];
      for (let page = 0; page < 3; page++) {
        const window = port.readWindow({ query, fieldIds: [columns.modified], limit: 2, start });
        assert(window.kind === 'page');
        seen.push(...window.rows.map(row => row.id));
        start = window.last ? { kind: 'after', cursor: window.last } : undefined;
      }
      expect(seen).toEqual(order.map(row => ids[row]).reverse());
      const recent = port.count({ ...query, where: [{ kind: 'gt', fieldId: columns.modified, value: times[2] }] });
      expect(recent).toMatchObject({ total: 2 });
    });
  });
}

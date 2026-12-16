import { formatHostFileLocator } from '@app/schemas/file-locator';
import assert from 'node:assert/strict';
import { describe, expect, it } from 'vitest';
import type { SemanticFieldPort } from '../semanticFields.ts';
import type { SemanticRecordValue } from '../semanticRecords.ts';

/** 各端通过自己的行入口准备数据；所有结构改动与撤回都只经插件合同操作。 */
export interface SemanticFieldContractFixture {
  fields: SemanticFieldPort;
  otherTag: SemanticFieldPort;
  /** otherTag 的标签 ID，改成关系字段时用作目标标签。 */
  otherTagId: string;
  assetId: string;
  add(values: Readonly<Record<string, SemanticRecordValue>>): string;
  read(id: string): { revision: number; values: Readonly<Record<string, SemanticRecordValue>> };
  set(id: string, values: Readonly<Record<string, SemanticRecordValue>>): void;
}
export function defineSemanticFieldContract(name: string, arrange: () => SemanticFieldContractFixture) {
  describe(name, () => {
    it('文件链接按原顺序保存，路径无需存在，重复项拒绝，改成文字再撤回可还原', () => {
      const {fields,add,read,set} = arrange();
      const f = fields.create({name:'文件',valueType:'file_links'});
      const locators = [formatHostFileLocator('/样例/报价 单.pdf'),formatHostFileLocator('C:/合同/附件')];
      const value = {kind:'files',locators} as const;
      const id = add({[f.id]:value});
      expect(read(id).values[f.id]).toEqual(value);
      expect(()=>set(id,{[f.id]:{kind:'files',locators:[locators[0],locators[0]]}})).toThrow();
      const change = fields.confirmType(f.id,'text',fields.previewType(f.id,'text'));
      assert(change.kind==='changed');
      expect(read(id).values[f.id]).toBe('/样例/报价 单.pdf\nC:\\合同\\附件');
      const back = fields.confirmType(f.id,'file_links',fields.previewType(f.id,'file_links'));
      assert(back.kind==='changed');
      expect(read(id).values[f.id]).toEqual(value);
      fields.undo(back.changeId);
      fields.undo(change.changeId);
      expect(read(id).values[f.id]).toEqual(value);
      set(id,{[f.id]:{kind:'files',locators:[]}});
      expect(read(id).values).not.toHaveProperty(f.id);
    });

    it('新建、改名和删除之后仍能用原 ID 找回整列，标签外的操作不能影响这批数据', () => {
      const { fields, otherTag, add, read } = arrange();
      const { id } = fields.create({ name: '备注', valueType: 'text' });
      const row = add({ [id]: '留给复核' });
      expect(otherTag.list()).toEqual([]);
      expect(() => otherTag.remove(id)).toThrow();
      const rename = fields.rename(id, '补充说明');
      expect(fields.list()).toMatchObject([{ id, name: '补充说明' }]);
      expect(read(row).values[id]).toBe('留给复核');
      const remove = fields.remove(id);
      expect(fields.list()).toEqual([]);
      expect(read(row).values).toEqual({});
      const later = fields.create({ name: '数量', valueType: 'number' });
      expect(() => otherTag.undo(remove.changeId)).toThrow();
      fields.undo(remove.changeId);
      fields.undo(rename.changeId);
      expect(fields.list().map(f => [f.id, f.name])).toEqual([[id, '备注'], [later.id, '数量']]);
      expect(read(row).values[id]).toBe('留给复核');
    });

    it('改型前展示精度损失，过期定义不能提交；确认后恢复原值时保留后来的备注', () => {
      const { fields, add, read, set } = arrange();
      const { id } = fields.create({ name: '报价', valueType: 'text' });
      const valid = add({ [id]: '1,200' });
      const invalid = add({ [id]: '9007199254740993' });
      const empty = add({});
      const preview = fields.previewType(id, 'number');
      expect(preview).toMatchObject({ affected: 2, cleared: 1 });
      expect(preview.samples).toEqual(expect.arrayContaining([
        { object: { kind: 'record', id: valid }, from: '1,200', to: '1200' },
        { object: { kind: 'record', id: invalid }, from: '9007199254740993', to: null },
      ]));
      const note = fields.create({ name: '说明', valueType: 'text' });
      const before = [read(valid), read(invalid), read(empty)];
      expect(fields.confirmType(id, 'number', preview)).toEqual({ kind: 'preview_stale' });
      expect([read(valid), read(invalid), read(empty)]).toEqual(before);
      const change = fields.confirmType(id, 'number', fields.previewType(id, 'number'));
      assert.equal(change.kind, 'changed');
      expect(fields.list()[0].valueType).toBe('number');
      expect(read(valid)).toMatchObject({ revision: before[0].revision + 1, values: { [id]: 1200 } });
      expect(read(invalid)).toMatchObject({ revision: before[1].revision + 1, values: {} });
      expect(read(empty)).toEqual(before[2]);
      set(valid, { [note.id]: '已经核对' });
      fields.undo(change.changeId);
      expect(read(valid).values).toEqual({ [id]: '1,200', [note.id]: '已经核对' });
      expect(read(invalid).values[id]).toBe('9007199254740993');
      expect(fields.list()[0].valueType).toBe('text');
    });

    it('数字转文字的确认绑定整列结果，不能用不同写法提交预览外的值', () => {
      const { fields, add, read } = arrange();
      const { id } = fields.create({ name: '读数', valueType: 'number' });
      const rows = [1, 2, 3, 4, 5, 6].map(value => add({ [id]: value }));
      const format = (value: number) => `${value} mm`;
      const preview = fields.previewType(id, 'text', format);
      expect(preview).toMatchObject({ affected: 6, cleared: 0 });
      expect(preview.samples).toHaveLength(5);
      const unseen = rows.find(row => !preview.samples.some(sample => sample.object.id === row));
      assert(unseen);
      const original = read(unseen).values[id];
      assert(typeof original === 'number');
      const mismatch = (value: number) => value === original ? String(value) : format(value);
      expect(fields.confirmType(id, 'text', preview, mismatch)).toEqual({ kind: 'preview_stale' });
      expect(read(unseen).values[id]).toBe(original);
      const change = fields.confirmType(id, 'text', preview, format);
      assert.equal(change.kind, 'changed');
      expect(read(unseen).values[id]).toBe(format(original));
      fields.undo(change.changeId);
      expect(read(unseen).values[id]).toBe(original);
    });

    it('有序引用、选定附件、执行者和周期都能写入、预览改型、确认并按原结构撤回', () => {
      const { fields, add, set, read, assetId } = arrange();
      const target = add({});
      const examples = [
        { name: '关联', type: 'object_refs', value: { kind: 'relation', targets: [{ kind: 'record', id: target }] } },
        { name: '原件', type: 'asset_refs', value: { kind: 'assets', assetIds: [assetId], selectedAssetId: assetId } },
        { name: '负责人', type: 'actor', value: { kind: 'actor', actor: { kind: 'external' } } },
        { name: '提醒', type: 'schedule', value: { kind: 'schedule', schedule: { kind: 'daily', time: '09:30' }, nextAt: null } },
      ] as const;
      for (const example of examples) {
        const field = fields.create({ name: example.name, valueType: example.type });
        set(target, { [field.id]: example.value });
        const before = read(target).values[field.id];
        if (example.type === 'schedule') expect(before).toMatchObject({ schedule: example.value.schedule, nextAt: expect.any(Number) });
        else expect(before).toEqual(example.value);
        const preview = fields.previewType(field.id,'text');
        expect(preview).toMatchObject({affected:1,cleared:0});
        const change = fields.confirmType(field.id,'text',preview);
        assert.equal(change.kind,'changed');
        expect(read(target).values[field.id]).toBe(JSON.stringify(before));
        const reverse = fields.previewType(field.id,example.type);
        expect(reverse).toMatchObject({affected:1,cleared:1});
        const clear = fields.confirmType(field.id,example.type,reverse);
        assert.equal(clear.kind,'changed');
        expect(read(target).values[field.id]).toBeUndefined();
        fields.undo(clear.changeId);
        fields.undo(change.changeId);
        expect(read(target).values[field.id]).toEqual(before);
      }
    });

    it('文字改成关系时可指定目标标签：旧值照常清空，撤回恢复类型、值并去掉目标；无效目标或非关系类型带目标整次拒绝', () => {
      const { fields, otherTagId, add, read, set } = arrange();
      const { id } = fields.create({ name: '依据', valueType: 'text' });
      const row = add({ [id]: '第三章' });
      const before = read(row);
      const preview = fields.previewType(id, 'object_refs');
      expect(preview).toMatchObject({ affected: 1, cleared: 1 });
      const rejected = expect.objectContaining({ code: 'invalid_definition' });
      expect(() => fields.confirmType(id, 'object_refs', preview, undefined, 'missing-tag')).toThrow(rejected);
      expect(() => fields.confirmType(id, 'number', fields.previewType(id, 'number'), undefined, otherTagId)).toThrow(rejected);
      expect(fields.list()).toMatchObject([{ id, valueType: 'text' }]);
      expect(read(row)).toEqual(before);

      const change = fields.confirmType(id, 'object_refs', preview, undefined, otherTagId);
      assert.equal(change.kind, 'changed');
      expect(fields.list()[0]).toMatchObject({ valueType: 'object_refs', targetTagId: otherTagId });
      expect(read(row).values[id]).toBeUndefined();
      // 目标即刻生效：这一行只带本标签，不是目标标签的对象，不能被关联。
      expect(() => set(row, { [id]: { kind: 'relation', targets: [{ kind: 'record', id: row }] } })).toThrow();
      fields.undo(change.changeId);
      expect(fields.list()[0]).toMatchObject({ valueType: 'text' });
      expect(fields.list()[0].targetTagId).toBeUndefined();
      expect(read(row).values[id]).toBe('第三章');

      // 原有调用方式不带目标，改出的关系字段不限目标。
      const open = fields.confirmType(id, 'object_refs', fields.previewType(id, 'object_refs'));
      assert.equal(open.kind, 'changed');
      expect(fields.list()[0]).toMatchObject({ valueType: 'object_refs' });
      expect(fields.list()[0].targetTagId).toBeUndefined();
    });

    it('不同插件对同一标签独立绑定，不能借另一标签的字段覆盖原角色', () => {
      const { fields, otherTag } = arrange();
      const field = fields.create({name:'处理阶段',valueType:'select',options:[{name:'审核'}]});
      const other = otherTag.create({name:'负责人',valueType:'actor'});
      fields.setBindings('first',{stage:field.id});
      fields.setBindings('second',{status:field.id});
      expect(() => fields.setBindings('first',{stage:other.id})).toThrow();
      expect(fields.bindings('first')).toEqual({stage:field.id});
      fields.setBindings('first',{});
      expect(fields.bindings('second')).toEqual({status:field.id});
      expect(field.createdBy?.kind).toBe('user');
      expect(field.optionCreators?.[field.options[0].id]?.kind).toBe('user');
    });

    it('撤回遇到后来填写且无法保留的值，整批保持现状；修正后撤回保留新值', () => {
      const { fields, add, read, set } = arrange();
      const { id } = fields.create({ name: '库存', valueType: 'number' });
      const first = add({ [id]: 12 }), second = add({ [id]: 3 });
      const change = fields.confirmType(id, 'text', fields.previewType(id, 'text'));
      assert.equal(change.kind, 'changed');
      set(second, { [id]: '待盘点' });
      const snapshot = [read(first), read(second)];
      expect(() => fields.undo(change.changeId)).toThrow();
      expect([read(first), read(second)]).toEqual(snapshot);
      expect(fields.list()[0].valueType).toBe('text');
      set(second, { [id]: '18' });
      expect(fields.undo(change.changeId)).toEqual({ savedFiltersSkipped: 0 });
      expect(read(first).values[id]).toBe(12);
      expect(read(second).values[id]).toBe(18);
    });

    it('预览后有人补填或改写同一列，即使影响数量相同也要重新确认', () => {
      const { fields, add, read, set } = arrange();
      const { id } = fields.create({ name: '重量', valueType: 'text' });
      const row = add({ [id]: '未知' });
      const first = fields.previewType(id, 'number');
      set(row, { [id]: '待称重' });
      expect(fields.confirmType(id, 'number', first)).toEqual({ kind: 'preview_stale' });
      const second = fields.previewType(id, 'number');
      const later = add({ [id]: '需重测' });
      expect(fields.confirmType(id, 'number', second)).toEqual({ kind: 'preview_stale' });
      expect(read(row).values[id]).toBe('待称重');
      expect(read(later).values[id]).toBe('需重测');
      expect(fields.list()[0].valueType).toBe('text');
    });

    it('选项改名保留身份与色相，删选项清掉已选的值，撤回恢复选项顺序和值', () => {
      const { fields, add, read } = arrange();
      const field = fields.create({ name: '阶段', valueType: 'select', options: [
        { name: '已完成', category: 'done', color: 'green' }, { name: '待跟进', category: 'todo' },
      ] });
      const [done, pending] = field.options;
      const a = add({ [field.id]: done.id }), b = add({ [field.id]: pending.id });
      const before = read(a);
      const edit = fields.updateOptions(field.id, [{ id: done.id, name: '完结' }]);
      expect(fields.list()[0].options).toEqual([{ id: done.id, name: '完结', category: 'done', color: 'green' }]);
      expect(read(a)).toEqual(before);
      expect(read(b).values).toEqual({});
      fields.undo(edit.changeId);
      expect(fields.list()[0].options).toEqual(field.options);
      expect(read(b).values[field.id]).toBe(pending.id);
    });
  });
}

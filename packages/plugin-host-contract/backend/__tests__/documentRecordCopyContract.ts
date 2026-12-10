import assert from 'node:assert/strict';
import { expect, it } from 'vitest';
import type { SemanticRecordPort, SemanticRecordWriteResult } from '../semanticRecords.ts';
import type { SemanticFieldPort } from '../semanticFields.ts';

interface CopyFixture {
  port: SemanticRecordPort;
  original: string;
  external: string;
  sharedTag: string;
  fields(tag: string): SemanticFieldPort;
  duplicate(
    source: string
  ): Promise<{ documentId: string; fieldIds: Readonly<Record<string, string>> }>;
}

function written(result: SemanticRecordWriteResult) {
  assert.equal(result.kind, 'written');
  return result.receipt.id;
}

export function defineDocumentRecordCopyContract(name: string, arrange: () => CopyFixture) {
  it(`${name}：补编号按创建先后，批次回滚和重放不占号，回收与整表复制保留号码`, async () => {
    const {port, original, external, fields, duplicate} = arrange();
    const tag = port.readOwnedTagId(original);
    assert(tag);
    const definitions = fields(tag);
    const create = (containerId: string, positionKey='a0') => ({
      kind:'create', containerId, positionKey, expectedRevision:0, cells:{},
    } as const);
    const a = written(port.write(create(original,'a9')));
    const b = written(port.write(create(original,'a1')));
    const seq = definitions.create({name:'编号',valueType:'number',generated:'sequence'});
    expect(definitions.list()).toContainEqual(seq);
    expect([port.read(a)?.values[seq.id],port.read(b)?.values[seq.id]]).toEqual([1,2]);
    const first = port.read(a);
    assert(first);
    const move = port.write({kind:'move',id:a,positionKey:'Z9',expectedRevision:first.revision});
    expect(move).toMatchObject({kind:'written',receipt:{revision:first.revision}});
    expect(port.read(a)?.values[seq.id]).toBe(1);
    expect(() => definitions.previewType(seq.id,'text')).toThrow();
    const row = port.read(b);
    assert(row);
    const set = {kind:'set',id:b,expectedRevision:row.revision,cells:{[seq.id]:{value:null}}} as const;
    expect(port.writeBatch([create(original),set])).toMatchObject({kind:'rejected',failure:{kind:'readonly_system_field'}});
    const key = {idempotencyKey:'third'};
    const c = written(port.write(create(original),key));
    expect(written(port.write(create(original),key))).toBe(c);
    expect(port.read(c)?.values[seq.id]).toBe(3);
    const trash = port.write({kind:'trash',id:b,expectedRevision:row.revision});
    assert(trash.kind==='written');
    const d = written(port.write(create(original)));
    expect(port.read(d)?.values[seq.id]).toBe(4);
    written(port.write({kind:'restore',id:b,expectedRevision:trash.receipt.revision}));
    expect(port.read(b)?.values[seq.id]).toBe(2);
    expect(port.read(written(port.write(create(external))))?.values).not.toHaveProperty(seq.id);
    const copied = await duplicate(original);
    const own = port.readOwnedTagId(copied.documentId);
    assert(own);
    expect(fields(own).list().find(f=>f.id === copied.fieldIds[seq.id])?.generated).toBe('sequence');
    expect(port.read(written(port.write(create(copied.documentId))))?.values[copied.fieldIds[seq.id]]).toBe(5);
    expect(port.read(written(port.write(create(original))))?.values[seq.id]).toBe(5);
  });

  it(`${name}：在一个容器内复制多选字段，映射独立选项、重新归因并保留其他容器的行`, () => {
    const { port, original, external, fields, sharedTag: tagId } = arrange();
    const definitions = fields(tagId);
    const source = definitions.create({
      name: '归类',
      valueType: 'multi_select',
      options: [
        { name: '甲', color: 'green' },
        { name: '乙', category: 'done' },
      ],
    });
    const originalValue = source.options.map(item => item.id).reverse();
    const generated = {
      kind: 'generation',
      batchId: 'b',
      inputRevision: 1,
      settingsRevision: 1,
      modelId: 'fixture',
    } as const;
    const create = (containerId: string) =>
      written(
        port.write({
          kind: 'create',
          containerId,
          expectedRevision: 0,
          positionKey: 'a0',
          cells: { [source.id]: { value: originalValue, source: generated } },
        })
      );
    const row = create(original),
      other = create(external);
    const input = { tagId, containerId: original, fieldId: source.id, name: '归类 副本' };
    const id = port.duplicateField(input);
    const dest = definitions.list().find(f => f.id === id);
    assert(dest);
    expect(dest.options).toMatchObject([
      { name: '甲', color: 'green' },
      { name: '乙', category: 'done' },
    ]);
    const values = dest.options.map(item => item.id).reverse();
    expect(values.every(id => !originalValue.includes(id))).toBe(true);
    expect(port.read(row)).toMatchObject({
      revision: 2,
      values: { [id]: values, [source.id]: originalValue },
    });
    expect(port.readCellSource(row, id)).toMatchObject({
      kind: 'user',
      writtenAt: expect.any(Number),
    });
    expect(port.readCellSource(row, source.id)).toMatchObject(generated);
    expect(port.read(other)?.values).toEqual({ [source.id]: originalValue });
    expect(() => port.duplicateField({ ...input, allowSimilar: true })).toThrowError(
      expect.objectContaining({ code: 'name_conflict' })
    );
    expect(definitions.list()).toHaveLength(2);
  });
  it(`${name}：复制关系保留原目标和反查，目标已回收仍可复制`, () => {
    const { port, original, external, fields, sharedTag: tagId } = arrange();
    const field = fields(tagId).create({ name: '引用', valueType: 'object_refs' });
    const create = { kind: 'create', positionKey: 'a0', expectedRevision: 0 } as const;
    const target = written(port.write({ ...create, containerId: external, cells: {} }));
    const ref = { kind: 'record', id: target } as const;
    const value = { kind: 'relation', targets: [ref] } as const;
    const row = written(
      port.write({ ...create, containerId: original, cells: { [field.id]: { value } } })
    );
    written(port.write({ kind: 'trash', id: target, expectedRevision: 1 }));
    const copy = port.duplicateField({
      tagId,
      containerId: original,
      fieldId: field.id,
      name: '引用 副本',
    });
    expect(port.read(row)?.values[copy]).toEqual(value);
    expect(port.readTargets(row, copy)).toEqual([{ target: ref, state: 'in_trash' }]);
    expect(port.readBacklinks(ref)).toContainEqual({ id: row, fieldId: copy });
  });
  it(`${name}：独立复制列、行来源和内外关系，两边改定义和撤回各自生效`, async () => {
    const { port, original, external, fields, duplicate } = arrange();
    const tag = port.readOwnedTagId(original);
    assert(tag);
    const source = fields(tag);
    const text = source.create({ name: '检验单', valueType: 'text' });
    const status = source.create({
      name: '阶段',
      valueType: 'select',
      options: [{ name: '待检', category: 'todo', color: 'teal' }],
    });
    const self = source.create({ name: '复核样本', valueType: 'object_refs', targetTagId: tag });
    const links = source.create({ name: '参照', valueType: 'object_refs' });
    source.setBindings('specimens', { stage: status.id });
    const create = {
      kind: 'create',
      expectedRevision: 0,
      positionKey: 'a0',
      containerId: original,
    } as const;
    const generated = {
      kind: 'generation',
      batchId: 'batch',
      inputRevision: 2,
      settingsRevision: 1,
      modelId: 'model',
    } as const;
    const sample = written(
      port.write({
        ...create,
        cells: {
          [text.id]: { value: '未读', source: generated },
          [status.id]: { value: status.options[0].id },
        },
      })
    );
    const other = written(port.write({ ...create, containerId: external, cells: {} }));
    const ref = { kind: 'record', id: sample } as const;
    written(
      port.write({
        kind: 'set',
        id: sample,
        expectedRevision: 1,
        cells: {
          [self.id]: { value: { kind: 'relation', targets: [ref] } },
          [links.id]: {
            value: {
              kind: 'relation',
              targets: [
                { kind: 'document', id: original },
                { kind: 'record', id: other },
              ],
            },
          },
        },
      })
    );
    const discarded = written(port.write({ ...create, cells: {} }));
    written(port.write({ kind: 'trash', id: discarded, expectedRevision: 1 }));
    const before = source.list();
    const { documentId, fieldIds } = await duplicate(original);
    const copyTag = port.readOwnedTagId(documentId);
    assert(copyTag && copyTag !== tag);
    const copied = fields(copyTag);
    expect(copied.list().map(f => f.id)).toEqual(before.map(f => fieldIds[f.id]));
    for (const field of before) {
      expect(fieldIds[field.id]).not.toBe(field.id);
      expect(copied.list().find(f => f.id === fieldIds[field.id])).toMatchObject({
        name: field.name,
        valueType: field.valueType,
        options: field.options,
        createdBy: field.createdBy,
        ...(field.optionCreators ? { optionCreators: field.optionCreators } : {}),
      });
    }
    expect(copied.bindings('specimens')).toEqual({ stage: fieldIds[status.id] });
    expect(copied.list().find(f => f.id === fieldIds[self.id])?.targetTagId).toBe(copyTag);
    const window = port.readWindow({
      query: { containerId: documentId, sort: { kind: 'manual' } },
      fieldIds: Object.values(fieldIds),
      limit: 10,
    });
    assert.equal(window.kind, 'page');
    expect(window.rows).toHaveLength(1);
    const row = window.rows[0];
    expect(row.id).not.toBe(sample);
    expect(row.revision).toBe(1);
    expect(port.readCellSource(row.id, fieldIds[text.id])).toEqual(
      port.readCellSource(sample, text.id)
    );
    expect(port.readCellSource(row.id, fieldIds[text.id])).toMatchObject(generated);
    expect(port.readTargets(row.id, fieldIds[self.id])).toEqual([
      { target: { kind: 'record', id: row.id }, state: 'active' },
    ]);
    expect(port.readTargets(row.id, fieldIds[links.id])).toEqual([
      { target: { kind: 'document', id: documentId }, state: 'active' },
      { target: { kind: 'record', id: other }, state: 'active' },
    ]);
    for (const [local, remote, id, remoteId, title, stage] of [
      [copied, source, row.id, sample, fieldIds[text.id], fieldIds[status.id]],
      [source, copied, sample, row.id, text.id, status.id],
    ] as const) {
      const otherFields = remote.list(),
        otherRow = port.read(remoteId);
      const isolated = () => {
        expect(remote.list()).toEqual(otherFields);
        expect(port.read(remoteId)).toEqual(otherRow);
      };
      const renamed = local.rename(title, '批号');
      expect(local.list().find(f => f.id === title)?.name).toBe('批号');
      isolated();
      local.undo(renamed.changeId);
      const preview = local.previewType(title, 'number');
      expect([preview.affected, preview.cleared]).toEqual([1, 1]);
      const converted = local.confirmType(title, 'number', preview);
      assert.equal(converted.kind, 'changed');
      expect(port.read(id)?.values[title]).toBeUndefined();
      isolated();
      expect(() => remote.undo(converted.changeId)).toThrow();
      local.undo(converted.changeId);
      expect(port.read(id)?.values[title]).toBe('未读');
      const options = local.updateOptions(stage, [
        { name: '完成', category: 'done', color: 'green' },
      ]);
      expect(port.read(id)?.values[stage]).toBeUndefined();
      isolated();
      local.undo(options.changeId);
      expect(port.read(id)?.values[stage]).toBe(status.options[0].id);
      const removed = local.remove(stage);
      expect(local.list().some(f => f.id === stage)).toBe(false);
      isolated();
      local.undo(removed.changeId);
      isolated();
    }
    const replacement = copied.remove(fieldIds[text.id]);
    const newColumn = copied.create({ name: text.name, valueType: 'number' });
    expect(newColumn.id).not.toBe(text.id);
    expect(() => copied.undo(replacement.changeId)).toThrow();
    expect(source.list().find(f => f.id === text.id)?.name).toBe(text.name);
  });
  it(`${name}：共享标签的列只复制一次，并列位置的两行和相互引用保持顺序`, async () => {
    const { port, original, external, sharedTag, fields, duplicate } = arrange();
    const common = fields(sharedTag);
    const title = common.create({ name: '编号', valueType: 'text' }).id;
    const ref = common.create({
      name: '对照件',
      valueType: 'object_refs',
      targetTagId: sharedTag,
    }).id;
    const create = { kind: 'create', expectedRevision: 0, positionKey: 'a0' } as const;
    const add = (containerId: string, value: string) =>
      written(port.write({ ...create, containerId, cells: { [title]: { value } } }));
    const a = add(original, '甲'),
      b = add(original, '乙'),
      other = add(external, '外部');
    const link = (id: string, targets: string[]) =>
      written(
        port.write({
          kind: 'set',
          id,
          expectedRevision: 1,
          cells: {
            [ref]: {
              value: { kind: 'relation', targets: targets.map(id => ({ kind: 'record', id })) },
            },
          },
        })
      );
    link(a, [b, other]);
    link(b, [a]);
    const { documentId, fieldIds } = await duplicate(original);
    const read = (containerId: string, column: string) => {
      const page = port.readWindow({
        query: { containerId, sort: { kind: 'manual' } },
        limit: 2,
        fieldIds: [column],
      });
      assert.equal(page.kind, 'page');
      return page.rows;
    };
    const copy = read(documentId, fieldIds[title]);
    expect(copy.map(row => row.values[fieldIds[title]])).toEqual(
      read(original, title).map(row => row.values[title])
    );
    const first = copy.find(row => row.values[fieldIds[title]] === '甲');
    const second = copy.find(row => row.values[fieldIds[title]] === '乙');
    assert(first && second);
    const target = (id: string) => ({ target: { kind: 'record', id }, state: 'active' });
    expect(port.readTargets(first.id, fieldIds[ref])).toEqual([target(second.id), target(other)]);
    expect(port.readTargets(second.id, fieldIds[ref])).toEqual([target(first.id)]);
    common.remove(title);
    expect(port.read(first.id)).toMatchObject({ revision: 1, values: { [fieldIds[title]]: '甲' } });
    expect(
      port.write({
        ...create,
        containerId: documentId,
        cells: { [fieldIds[title]]: { value: '后续' } },
      }).kind
    ).toBe('written');
  });
}

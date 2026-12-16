import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';

import { withActionActor, type ActionRunActor } from '../../../../action-ledger';
import { ACTION_LEDGER_SCHEMAS } from '../../../../action-ledger/infrastructure/sqlite/actionLedger.schema';
import { SEMANTIC_LAYER_SCHEMAS } from '../../../infrastructure/sqlite/semanticLayer.schema';
import { createSqliteSemanticLayer } from '../../../infrastructure/sqlite/createSqliteSemanticLayer';
import { SemanticLayerError, type SemanticDocumentPort } from '../../../definitions/semanticLayer';

const databases: Database.Database[] = [];
afterEach(() => {
  for (const db of databases.splice(0)) db.close();
});

function setup() {
  const db = new Database(':memory:');
  databases.push(db);
  db.pragma('foreign_keys = ON');
  db.exec(`
    CREATE TABLE projects (id TEXT PRIMARY KEY);
    CREATE TABLE workspace_nodes (
      id TEXT PRIMARY KEY, project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
      type TEXT NOT NULL, deleted_at INTEGER
    );
    CREATE TABLE conversations (conversation_id TEXT PRIMARY KEY);
    CREATE TABLE runs (id TEXT PRIMARY KEY, agent_spec_id TEXT, metadata_json TEXT);
    INSERT INTO runs (id, agent_spec_id) VALUES ('run-1', 'linnya-ai');
    INSERT INTO projects VALUES ('p1');
    INSERT INTO workspace_nodes VALUES
      ('a', 'p1', 'document', NULL), ('b', 'p1', 'document', NULL), ('c', 'p1', 'document', NULL);
  `);
  for (const statement of [...ACTION_LEDGER_SCHEMAS, ...SEMANTIC_LAYER_SCHEMAS]) db.exec(statement);
  const documents: SemanticDocumentPort = {
    read: id => {
      const row = db.prepare('SELECT project_id, type, deleted_at FROM workspace_nodes WHERE id = ?')
        .get(id) as { project_id: string | null; type: string; deleted_at: number | null } | undefined;
      return row ? { projectId: row.project_id, nodeType: row.type, deletedAt: row.deleted_at } : null;
    },
  };
  let time = 1_000;
  let id = 0;
  const layer = createSqliteSemanticLayer(db, documents, { now: () => (time += 10), newId: () => `id-${++id}` });
  const ref = (docId: string) => ({ kind: 'document', id: docId } as const);
  const write = (docId: string) => ({ projectId: 'p1', ref: ref(docId), expectedRevision: layer.readObject('p1', ref(docId)).revision });
  const tag = (docId: string, ...tags: string[]) => layer.tagObject(write(docId), tags);
  const set = (docId: string, patch: Record<string, unknown>) => layer.setValues(write(docId), patch);
  const read = (docId: string) => layer.readObject('p1', ref(docId));
  const tagNames = (docId: string) => read(docId).tags.map(item => item.name);
  return { db, layer, tag, set, read, tagNames };
}

function codeOf(action: () => unknown): string | undefined {
  try {
    action();
  } catch (error) {
    if (error instanceof SemanticLayerError) return error.code;
    throw error;
  }
  return undefined;
}

const run: ActionRunActor = {
  kind: 'run', runId: 'run-1', rootRunId: 'run-1', parentRunId: null, conversationId: 'conv-1', toolCallId: 'call-1',
};

describe('标签改名、合并、删除', () => {
  it('改名检查重名与相近名，不能和自己同名；撤回改回原名', () => {
    const { layer } = setup();
    layer.defineTag({ name: '文献' });
    layer.defineTag({ name: '会议' });
    expect(codeOf(() => layer.renameTag('文献', '会议'))).toBe('name_conflict');
    expect(codeOf(() => layer.renameTag('文献', '文献'))).toBe('invalid_definition');
    const change = layer.renameTag('文献', '论文');
    expect(change.summary).toEqual({ kind: 'rename_tag', from: '文献', to: '论文' });
    expect(layer.listTags().map(item => item.name)).toEqual(['会议', '论文'].sort());
    layer.undoChange(change.id);
    expect(layer.listTags().map(item => item.name).sort()).toEqual(['会议', '文献'].sort());
    expect(codeOf(() => layer.undoChange(change.id))).toBe('already_undone');
  });

  it('改名后又改名时，先撤回后来的', () => {
    const { layer } = setup();
    layer.defineTag({ name: '文献' });
    const first = layer.renameTag('文献', '论文');
    layer.renameTag('论文', '研究论文');
    expect(codeOf(() => layer.undoChange(first.id))).toBe('undo_conflict');
  });

  it('合并：对象改带目标标签，已带的不重复；目标补上来源的字段；撤回整批恢复', () => {
    const { layer, tag, set, read, tagNames } = setup();
    const year = layer.defineProperty({ name: '年份', valueType: 'number' });
    const venue = layer.defineProperty({ name: '会议名', valueType: 'text' });
    layer.defineTag({ name: '论文', fields: [{ propertyId: year.id }] });
    layer.defineTag({ name: '文献', fields: [{ propertyId: year.id }, { propertyId: venue.id }] });
    tag('a', '文献');
    set('a', { 年份: 2024, 会议名: 'NeurIPS' });
    tag('b', '论文', '文献');
    tag('c', '论文');

    const impact = layer.previewTagChange('文献', '论文');
    expect(impact.objects.map(item => item.id)).toEqual(['a', 'b']);
    expect(impact.alreadyTarget.map(item => item.id)).toEqual(['b']);
    expect(impact.addedFields).toEqual(['会议名']);

    const revisionBefore = read('a').revision;
    const change = layer.mergeTags('文献', '论文');
    expect(change.summary).toEqual({ kind: 'merge_tags', source: '文献', target: '论文', objects: 2 });
    expect(tagNames('a')).toEqual(['论文']);
    expect(tagNames('b')).toEqual(['论文']);
    expect(read('a').values).toEqual({ [year.id]: 2024, [venue.id]: 'NeurIPS' });
    expect(read('a').revision).toBe(revisionBefore + 1);
    expect(layer.listTags().map(item => item.name)).toEqual(['论文']);

    layer.undoChange(change.id);
    expect(tagNames('a')).toEqual(['文献']);
    expect(tagNames('b')).toEqual(['论文', '文献']);
    expect(tagNames('c')).toEqual(['论文']);
    expect(layer.listTags().find(item => item.name === '论文')?.fields.map(field => field.propertyId)).toEqual([year.id]);
    expect(read('a').values).toEqual({ [year.id]: 2024, [venue.id]: 'NeurIPS' });
  });

  it('不能合并到自己', () => {
    const { layer } = setup();
    layer.defineTag({ name: '论文' });
    expect(codeOf(() => layer.mergeTags('论文', '论文'))).toBe('invalid_definition');
  });

  it('删除标签：从对象上去掉，值保留；撤回后标签、对象与值都回来', () => {
    const { layer, tag, set, read, tagNames } = setup();
    const status = layer.defineProperty({ name: '状态', valueType: 'select', options: ['待核实', '已核实'] });
    layer.defineTag({ name: '待核实', fields: [{ propertyId: status.id }] });
    tag('a', '待核实');
    set('a', { 状态: '已核实' });
    const change = layer.deleteTag('待核实');
    expect(change.summary).toEqual({ kind: 'delete_tag', tag: '待核实', objects: 1 });
    expect(tagNames('a')).toEqual([]);
    expect(layer.listTags()).toEqual([]);
    layer.undoChange(change.id);
    expect(tagNames('a')).toEqual(['待核实']);
    expect(read('a').values).toEqual({ [status.id]: status.options[1].id });
  });

  it('撤回删除前名称被新标签占用时报冲突', () => {
    const { layer } = setup();
    layer.defineTag({ name: '待核实' });
    const change = layer.deleteTag('待核实');
    layer.defineTag({ name: '待核实' });
    expect(codeOf(() => layer.undoChange(change.id))).toBe('undo_conflict');
  });

  it('撤回时跳过已被物理删除的文档', () => {
    const { db, layer, tag, tagNames } = setup();
    layer.defineTag({ name: '论文' });
    tag('a', '论文');
    tag('b', '论文');
    const change = layer.deleteTag('论文');
    db.prepare("DELETE FROM workspace_nodes WHERE id = 'b'").run();
    layer.undoChange(change.id);
    expect(tagNames('a')).toEqual(['论文']);
  });
});

describe('字段改名、删除、改类型、改选项', () => {
  it('字段改名不能含点，插件字段只读', () => {
    const { db, layer } = setup();
    layer.defineProperty({ name: '作者', valueType: 'text' });
    expect(codeOf(() => layer.renameProperty('作者', 'a.b'))).toBe('reserved_name');
    db.prepare(`INSERT INTO semantic_properties (id, name, name_key, value_type, options_json, owner_plugin_id, created_at)
      VALUES ('slides.pageCount', 'slides.pageCount', 'slides.pagecount', 'number', '[]', 'slides', 1)`).run();
    expect(codeOf(() => layer.renameProperty('slides.pageCount', '页数'))).toBe('readonly_property');
    const change = layer.renameProperty('作者', '第一作者');
    expect(layer.listProperties().map(item => item.name)).toContain('第一作者');
    layer.undoChange(change.id);
    expect(layer.listProperties().map(item => item.name)).toContain('作者');
  });

  it('删除字段：从标签里消失，值不动；撤回后原样显示', () => {
    const { layer, tag, set, read } = setup();
    const author = layer.defineProperty({ name: '作者', valueType: 'text' });
    layer.defineTag({ name: '论文', fields: [{ propertyId: author.id }] });
    tag('a', '论文');
    set('a', { 作者: '张三' });
    const change = layer.deleteProperty('作者');
    expect(read('a').fields).toEqual([]);
    expect(read('a').values).toEqual({});
    layer.undoChange(change.id);
    expect(read('a').values).toEqual({ [author.id]: '张三' });
  });

  it('文字改数字：先预览能转、转不了、变空的个数；执行后转不了的清除，撤回恢复原值', () => {
    const { layer, tag, set, read } = setup();
    const year = layer.defineProperty({ name: '年份', valueType: 'text' });
    layer.defineTag({ name: '论文', fields: [{ propertyId: year.id }] });
    for (const [doc, value] of [['a', '2,024'], ['b', '去年'], ['c', '  ']] as const) {
      tag(doc, '论文');
      set(doc, { 年份: value });
    }
    const preview = layer.previewPropertyType('年份', 'number');
    expect([preview.total, preview.converted, preview.failed, preview.emptied]).toEqual([3, 1, 1, 1]);
    expect(preview.samples.failed).toEqual([{ ref: { kind: 'document', id: 'b' }, from: '去年', to: null }]);
    const change = layer.changePropertyType('年份', 'number');
    expect(change.summary).toMatchObject({ kind: 'change_property_type', fromType: 'text', toType: 'number', objects: 3, failed: 2 });
    expect(read('a').values).toEqual({ [year.id]: 2024 });
    expect(read('b').values).toEqual({});
    expect(codeOf(() => set('a', { 年份: 'abc' }))).toBe('invalid_value');
    layer.undoChange(change.id);
    expect(layer.listProperties()[0].valueType).toBe('text');
    expect(read('a').values).toEqual({ [year.id]: '2,024' });
    expect(read('b').values).toEqual({ [year.id]: '去年' });
    expect(read('c').values).toEqual({ [year.id]: '  ' });
  });

  it('数字预览与写入只接受分组明确且能保留精度的值，撤回恢复每项原文', () => {
    const { db, layer, tag, set, read } = setup();
    const amount = layer.defineProperty({ name: '数额', valueType: 'text' });
    layer.defineTag({ name: '报价', fields: [{ propertyId: amount.id }] });
    const cases: readonly [string, number | undefined][] = [
      ['1,200', 1200], ['1,23', undefined], ['1 2', undefined], ['面议', undefined],
      ['9007199254740992', undefined], ['9007199254740993', undefined], ['9007199254740991', 9007199254740991],
      ['-12，345.60', -12345.6], ['1 234 567', 1234567], ['+.100e1', 1],
      ['0.10000000000000001', undefined], ['1e-999', undefined], ['1,234 567', undefined],
    ];
    const insert = db.prepare("INSERT INTO workspace_nodes VALUES (?, 'p1', 'document', NULL)");
    for (const [text] of cases) {
      insert.run(text);
      tag(text, '报价');
      set(text, { 数额: text });
    }
    const preview = layer.previewPropertyType('数额', 'number');
    expect(preview).toMatchObject({ total: 13, converted: 5, failed: 8, emptied: 0 });
    for (const sample of preview.samples.failed) {
      expect(cases).toContainEqual([sample.from, undefined]);
      expect(sample.to).toBeNull();
    }
    const change = layer.changePropertyType('数额', 'number');
    for (const [text, expected] of cases) expect(read(text).values[amount.id]).toBe(expected);
    layer.undoChange(change.id);
    for (const [text] of cases) expect(read(text).values[amount.id]).toBe(text);
  });

  it('文字改单选按出现先后生成选项；超过上限报错', () => {
    const { layer, tag, set, read } = setup();
    const venue = layer.defineProperty({ name: '会议', valueType: 'text' });
    layer.defineTag({ name: '论文', fields: [{ propertyId: venue.id }] });
    tag('a', '论文'); set('a', { 会议: 'ICML' });
    tag('b', '论文'); set('b', { 会议: 'icml' });
    tag('c', '论文'); set('c', { 会议: 'NeurIPS' });
    const preview = layer.previewPropertyType('会议', 'select');
    expect(preview.toOptions.map(option => option.name)).toEqual(['ICML', 'NeurIPS']);
    expect(preview.converted).toBe(3);
    layer.changePropertyType('会议', 'select');
    const property = layer.listProperties()[0];
    expect(read('a').values[venue.id]).toBe(read('b').values[venue.id]);
    expect(property.options.find(option => option.id === read('c').values[venue.id])?.name).toBe('NeurIPS');
  });

  it('生成的选项超过上限时拒绝改成单选', () => {
    const { layer, tag, set } = setup();
    const note = layer.defineProperty({ name: '备注', valueType: 'text' });
    layer.defineTag({ name: '论文', fields: [{ propertyId: note.id }] });
    tag('a', '论文');
    set('a', { 备注: Array.from({ length: 51 }, (_, index) => `v${index}`).join('、') });
    expect(codeOf(() => layer.previewPropertyType('备注', 'multi_select'))).toBe('invalid_definition');
    expect(layer.previewPropertyType('备注', 'select').toOptions).toHaveLength(1);
  });

  it('改类型后又改了一次，撤回先前那次报冲突', () => {
    const { layer } = setup();
    layer.defineProperty({ name: '年份', valueType: 'text' });
    const first = layer.changePropertyType('年份', 'number');
    layer.changePropertyType('年份', 'text');
    expect(codeOf(() => layer.undoChange(first.id))).toBe('undo_conflict');
  });

  it('撤回较早的改型时比对关联目标，旧记录没有目标字段时按原规则处理', () => {
    const { db, layer } = setup();
    const tagA = layer.defineTag({ name: '甲表' });
    const tagB = layer.defineTag({ name: '乙表' });
    layer.defineProperty({ name: '关联', valueType: 'text' });
    layer.defineProperty({ name: '同目标', valueType: 'text' });
    const toA = (name: string) =>
      layer.prepareTypeChange(name, 'object_refs', undefined, commit => commit(), undefined, tagA.id);
    const toB = (name: string) =>
      layer.prepareTypeChange(name, 'object_refs', undefined, commit => commit(), undefined, tagB.id);

    const first = toA('关联');
    layer.changePropertyType('关联', 'number');
    toB('关联');
    expect(layer.listProperties().find(item => item.name === '关联')).toMatchObject({
      valueType: 'object_refs',
      targetTagId: tagB.id,
    });
    expect(codeOf(() => layer.undoChange(first.id))).toBe('undo_conflict');

    // 旧记录没有记录改后的目标，仍按原来的类型与选项比对处理。
    db.prepare(
      "UPDATE semantic_schema_changes SET undo_json=json_remove(undo_json,'$.to.targetTagId') WHERE id=?"
    ).run(first.id);
    layer.undoChange(first.id);
    expect(layer.listProperties().find(item => item.name === '关联')).toMatchObject({
      valueType: 'text',
    });
    expect(layer.listProperties().find(item => item.name === '关联')?.targetTagId).toBeUndefined();

    // 后来改型仍落到同一个关系目标时可以撤回更早那次。
    const same = toA('同目标');
    layer.changePropertyType('同目标', 'number');
    toA('同目标');
    layer.undoChange(same.id);
    expect(layer.listProperties().find(item => item.name === '同目标')).toMatchObject({
      valueType: 'text',
    });
  });

  it('编辑选项：改名、调顺序、新增、删除；用到被删选项的值清除，撤回恢复', () => {
    const { layer, tag, set, read } = setup();
    const topics = layer.defineProperty({ name: '主题', valueType: 'multi_select', options: ['电池', '光伏', '储能'] });
    const [battery, solar, storage] = topics.options;
    layer.defineTag({ name: '研究', fields: [{ propertyId: topics.id }] });
    tag('a', '研究'); set('a', { 主题: ['电池', '光伏'] });
    tag('b', '研究'); set('b', { 主题: ['光伏'] });
    tag('c', '研究'); set('c', { 主题: ['储能'] });
    const change = layer.updatePropertyOptions('主题', [
      { id: storage.id, name: '储能系统' }, { id: battery.id, name: '电池' }, { name: '氢能' },
    ]);
    expect(change.summary).toEqual({
      kind: 'update_options', property: '主题', added: ['氢能'],
      renamed: [{ from: '储能', to: '储能系统' }], removed: ['光伏'], objects: 2,
    });
    expect(read('a').values[topics.id]).toEqual([battery.id]);
    expect(read('b').values).toEqual({});
    expect(read('c').values[topics.id]).toEqual([storage.id]);
    layer.undoChange(change.id);
    expect(layer.listProperties()[0].options).toEqual(topics.options);
    expect(read('a').values[topics.id]).toEqual([battery.id, solar.id]);
    expect(read('b').values[topics.id]).toEqual([solar.id]);
  });

  it('选项改动之后又改过，撤回先前那次报冲突', () => {
    const { layer } = setup();
    const status = layer.defineProperty({ name: '状态', valueType: 'select', options: ['草稿', '定稿'] });
    const first = layer.updatePropertyOptions('状态', [{ id: status.options[0].id, name: '初稿' }, { id: status.options[1].id, name: '定稿' }]);
    layer.updatePropertyOptions('状态', [{ id: status.options[0].id, name: '初稿' }]);
    expect(codeOf(() => layer.undoChange(first.id))).toBe('undo_conflict');
  });
});

describe('标签字段默认值随改类型、改选项转换', () => {
  const defaultOf = (layer: ReturnType<typeof setup>['layer'], tagName: string, propertyId: string) =>
    layer.listTags().find(item => item.name === tagName)?.fields.find(field => field.propertyId === propertyId)?.defaultValue;

  it('改类型时能转的默认值按同一规则转换，转不了的清除；之后打标签正常，撤回恢复原默认值', () => {
    const { layer, tag } = setup();
    const level = layer.defineProperty({ name: '级别', valueType: 'text' });
    layer.defineTag({ name: '紧急', fields: [{ propertyId: level.id, defaultValue: '高' }] });
    layer.defineTag({ name: '常规', fields: [{ propertyId: level.id, defaultValue: '3' }] });

    const change = layer.changePropertyType('级别', 'number');
    expect(defaultOf(layer, '紧急', level.id)).toBeUndefined();
    expect(defaultOf(layer, '常规', level.id)).toBe(3);
    expect(tag('a', '紧急').values).toEqual({});
    expect(tag('b', '常规').values).toEqual({ [level.id]: 3 });

    layer.undoChange(change.id);
    expect(defaultOf(layer, '紧急', level.id)).toBe('高');
    expect(defaultOf(layer, '常规', level.id)).toBe('3');
  });

  it('文字改单选时默认值参与生成选项，并转成选项 ID', () => {
    const { layer, tag } = setup();
    const venue = layer.defineProperty({ name: '会议', valueType: 'text' });
    layer.defineTag({ name: '论文', fields: [{ propertyId: venue.id, defaultValue: 'ICML' }] });
    expect(layer.previewPropertyType('会议', 'select').toOptions.map(option => option.name)).toEqual(['ICML']);
    layer.changePropertyType('会议', 'select');
    const [icml] = layer.listProperties()[0].options;
    expect(defaultOf(layer, '论文', venue.id)).toBe(icml.id);
    expect(tag('a', '论文').values).toEqual({ [venue.id]: icml.id });
  });

  it('删选项时清除用到它的默认值（多选只去掉那一项）；撤回恢复', () => {
    const { layer, tag } = setup();
    const status = layer.defineProperty({ name: '状态', valueType: 'select', options: ['草稿', '定稿'] });
    const topics = layer.defineProperty({ name: '主题', valueType: 'multi_select', options: ['电池', '光伏'] });
    const [draft, final] = status.options;
    const [battery, solar] = topics.options;
    layer.defineTag({
      name: '研究',
      fields: [{ propertyId: status.id, defaultValue: '草稿' }, { propertyId: topics.id, defaultValue: ['电池', '光伏'] }],
    });

    const statusChange = layer.updatePropertyOptions('状态', [{ id: final.id, name: '定稿' }]);
    const topicsChange = layer.updatePropertyOptions('主题', [{ id: battery.id, name: '电池' }]);
    expect(defaultOf(layer, '研究', status.id)).toBeUndefined();
    expect(defaultOf(layer, '研究', topics.id)).toEqual([battery.id]);
    expect(tag('a', '研究').values).toEqual({ [topics.id]: [battery.id] });

    layer.undoChange(topicsChange.id);
    layer.undoChange(statusChange.id);
    expect(defaultOf(layer, '研究', status.id)).toBe(draft.id);
    expect(defaultOf(layer, '研究', topics.id)).toEqual([battery.id, solar.id]);
  });

  it('撤回时不覆盖之后改过的默认值', () => {
    const { layer } = setup();
    const level = layer.defineProperty({ name: '级别', valueType: 'text' });
    layer.defineTag({ name: '紧急', fields: [{ propertyId: level.id, defaultValue: '5' }] });
    const change = layer.changePropertyType('级别', 'number');
    layer.setTagFields('紧急', [{ propertyId: level.id, defaultValue: 9 }]);
    layer.undoChange(change.id);
    expect(defaultOf(layer, '紧急', level.id)).toBe('9');
  });
});

describe('撤回与恢复按当前定义整理值', () => {
  it('撤回改型与删选项保留同一文档后填的值与主动清空', () => {
    const { layer, tag, set, read } = setup();
    const number = layer.defineProperty({ name: '编号', valueType: 'text' });
    const status = layer.defineProperty({ name: '状态', valueType: 'select', options: ['草稿', '完成'] });
    layer.defineTag({ name: '任务', fields: [{ propertyId: number.id }, { propertyId: status.id }] });
    for (const doc of ['a', 'b', 'c']) {
      tag(doc, '任务');
      set(doc, { 编号: '0012', 状态: '草稿' });
    }
    const change = layer.changePropertyType('编号', 'number');
    set('a', { 编号: 47 });
    set('b', { 编号: null });
    layer.undoChange(change.id);
    expect(['a', 'b', 'c'].map(doc => read(doc).values[number.id])).toEqual(['47', undefined, '0012']);

    const options = layer.updatePropertyOptions('状态', [status.options[1]]);
    set('a', { 状态: '完成' });
    layer.undoChange(options.id);
    expect(['a', 'b'].map(doc => read(doc).values[status.id])).toEqual([status.options[1].id, status.options[0].id]);
  });

  it('只有改前值的历史批次仍能撤回旧的数字转换，并保留后来手改的值', () => {
    const { db, layer, tag, set, read } = setup();
    const amount = layer.defineProperty({ name: '数额', valueType: 'text' });
    layer.defineTag({ name: '报价', fields: [{ propertyId: amount.id }] });
    for (const doc of ['a', 'b']) {
      tag(doc, '报价');
      set(doc, { 数额: '1,23' });
    }
    const change = layer.changePropertyType('数额', 'number');
    // 早期差量没有 after，旧规则把两份原文都写成了 123，之后用户把第二份改为 99。
    db.prepare(`UPDATE semantic_schema_changes SET undo_json=json_set(json_remove(undo_json,'$.historyToken'),'$.values',(
      SELECT json_group_array(json_object('kind',kind,'id',id,'before',json(before_json))) FROM semantic_retype_cells
      WHERE token=json_extract(semantic_schema_changes.undo_json,'$.historyToken'))) WHERE id=?`).run(change.id);
    set('a', { 数额: 123 });
    set('b', { 数额: 99 });
    layer.undoChange(change.id);
    expect([read('a').values[amount.id], read('b').values[amount.id]]).toEqual(['1,23', '99']);
  });

  it('撤回改类型时，改动之后写入的值按回退后的类型转换，转不了的清除', () => {
    const { layer, tag, set, read } = setup();
    const year = layer.defineProperty({ name: '年份', valueType: 'text' });
    layer.defineTag({ name: '论文', fields: [{ propertyId: year.id }] });
    tag('a', '论文'); set('a', { 年份: '2024' });
    tag('b', '论文');
    const change = layer.changePropertyType('年份', 'number');
    set('b', { 年份: 42 });
    const revisionBeforeUndo = read('b').revision;
    layer.undoChange(change.id);
    expect(read('a').values).toEqual({ [year.id]: '2024' });
    expect(read('b').values).toEqual({ [year.id]: '42' });
    expect(read('b').revision).toBe(revisionBeforeUndo + 1);
  });

  it('撤回改类型时，改动之后写入、回退后转不了的值清除，旧值留在对象版本里', () => {
    const { layer, tag, set, read } = setup();
    const done = layer.defineProperty({ name: '完成', valueType: 'checkbox' });
    layer.defineTag({ name: '任务', fields: [{ propertyId: done.id }] });
    tag('a', '任务');
    const change = layer.changePropertyType('完成', 'text');
    set('a', { 完成: '进行中' });
    const revisionWithText = read('a').revision;
    layer.undoChange(change.id);
    expect(read('a').values).toEqual({});
    expect(read('a').revision).toBe(revisionWithText + 1);
  });

  it('撤回改选项时，改动之后用了新选项的值去掉该选项，不留悬空 ID', () => {
    const { layer, tag, set, read } = setup();
    const status = layer.defineProperty({ name: '状态', valueType: 'select', options: ['草稿', '定稿'] });
    const topics = layer.defineProperty({ name: '主题', valueType: 'multi_select', options: ['电池'] });
    const [battery] = topics.options;
    layer.defineTag({ name: '研究', fields: [{ propertyId: status.id }, { propertyId: topics.id }] });
    tag('a', '研究');
    const statusChange = layer.updatePropertyOptions('状态', [...status.options, { name: '归档' }]);
    const topicsChange = layer.updatePropertyOptions('主题', [{ id: battery.id, name: '电池' }, { name: '氢能' }]);
    set('a', { 状态: '归档', 主题: ['电池', '氢能'] });
    layer.undoChange(topicsChange.id);
    layer.undoChange(statusChange.id);
    expect(read('a').values).toEqual({ [topics.id]: [battery.id] });
  });

  it('按版本恢复时，旧版本里的值按当前定义转换，转不了或选项已删的清除', () => {
    const { layer, tag, set, read } = setup();
    const year = layer.defineProperty({ name: '年份', valueType: 'text' });
    const status = layer.defineProperty({ name: '状态', valueType: 'select', options: ['草稿', '定稿'] });
    layer.defineTag({ name: '论文', fields: [{ propertyId: year.id }, { propertyId: status.id }] });
    tag('a', '论文');
    set('a', { 年份: '2,024', 状态: '草稿' });
    const oldRevision = read('a').revision;
    set('a', { 年份: '2025', 状态: '定稿' });
    layer.changePropertyType('年份', 'number');
    layer.updatePropertyOptions('状态', [{ id: status.options[1].id, name: '定稿' }]);

    const restored = layer.restoreObject(
      { projectId: 'p1', ref: { kind: 'document', id: 'a' }, expectedRevision: read('a').revision },
      oldRevision,
    );
    expect(restored.values).toEqual({ [year.id]: 2024 });
    expect(codeOf(() => set('a', { 状态: '定稿' }))).toBeUndefined();
  });
});

describe('改动记录', () => {
  it('记下执行者、对话与 Agent；新建标签也记下是谁建的', () => {
    const { layer } = setup();
    withActionActor(run, () => layer.defineTag({ name: '论文' }));
    layer.defineTag({ name: '会议' });
    const byName = new Map(layer.listTags().map(item => [item.name, item.createdBy]));
    expect(byName.get('论文')).toEqual({ kind: 'run', conversationId: 'conv-1', agentId: 'linnya-ai', rootAgentId: 'linnya-ai' });
    expect(byName.get('会议')).toEqual({ kind: 'user', conversationId: null, agentId: null, rootAgentId: null });
    const change = withActionActor(run, () => layer.deleteTag('论文'));
    expect(change.actor).toEqual({ kind: 'run', conversationId: 'conv-1', runId: 'run-1', agentId: 'linnya-ai', rootAgentId: 'linnya-ai' });
    layer.renameTag('会议', '会议纪要');
    expect(layer.listChanges().map(item => item.summary.kind)).toEqual(['rename_tag', 'delete_tag']);
  });

  it('调用方附上的数据在撤回时原样交还', () => {
    const { db, layer } = setup();
    layer.defineTag({ name: '论文' });
    const result = db.transaction(() => {
      const change = layer.deleteTag('论文');
      layer.attachToChange(change.id, 'savedFilters', [{ id: 'f1' }]);
      return change;
    })();
    expect(layer.readChange(result.id).attachments).toEqual({ savedFilters: [{ id: 'f1' }] });
    expect(layer.undoChange(result.id).attachments).toEqual({ savedFilters: [{ id: 'f1' }] });
    expect(codeOf(() => layer.undoChange('missing'))).toBe('change_not_found');
  });
});

import { formatHostFileLocator } from '@app/schemas/file-locator';
import assert from 'node:assert/strict';
import { expect, it } from 'vitest';
import type {
  SemanticRecordCondition,
  SemanticRecordQuery,
  SemanticRecordValue,
} from '../semanticRecords.ts';
import type { SemanticRecordContractFixture } from './semanticRecordContract.ts';

export function defineRecordQueryScenarios(arrange: () => SemanticRecordContractFixture) {
  it('多文件按首个文件名排序，可筛选任一文件名，目录名不参与筛选', () => {
    const {fields, port, containerId} = arrange();
    const fieldId = fields.create({name: '本机文件', valueType: 'file_links'}).id;
    const add = (...paths: string[]) => {
      const result = port.write({kind:'create', positionKey:'a0', containerId, expectedRevision:0, cells:{
        [fieldId]:{value:{kind:'files',locators:paths.map(formatHostFileLocator)}}
      }});
      assert.equal(result.kind,'written');
      return result.receipt.id;
    };
    const last = add('/a/Z.pdf','/b/合同 A.txt'), first = add('/合同/B.pdf'), empty = add();
    const query = {containerId, sort:{kind:'field',fieldId,direction:'asc'}} as const;
    const ids = (where: readonly SemanticRecordCondition[]) => {
      const page = port.readWindow({query:{...query,where},fieldIds:[],limit:3});
      assert.equal(page.kind,'page');
      return page.rows.map(row => row.id);
    };
    expect(ids([])).toEqual([first,last,empty]);
    expect(ids([{kind:'contains',fieldId,value:'合同 a'}])).toEqual([last]);
    expect(ids([{kind:'contains',fieldId,value:'合同'}])).toEqual([last]);
    expect(ids([{kind:'empty',fieldId}])).toEqual([empty]);
    expect(ids([{kind:'not_empty',fieldId}])).toEqual([first,last]);
  });

  it('按周期已存的下次时刻筛选与排序，到期含截止点，翻页沿用同一时刻', () => {
    const { fields, port, containerId } = arrange();
    const fieldId = fields.create({name:'复查周期',valueType:'schedule'}).id;
    const add = (positionKey:string, days:number|null) => {
      const date = new Date(Date.now() + (days ?? 0)*86_400_000).toISOString().slice(0,10);
      const result = port.write({kind:'create',containerId,expectedRevision:0,positionKey,cells:{[fieldId]:{
        value:{kind:'schedule',schedule:days === null ? null : {kind:'once',date,time:'12:00'},nextAt:null}}}});
      assert.equal(result.kind,'written');
      return result.receipt.id;
    };
    const missing = add('a0',null), later = add('a1',8), first = add('a2',7);
    const stored = port.read(first)?.values[fieldId];
    assert.ok(stored && typeof stored === 'object' && 'kind' in stored && stored.kind === 'schedule' && stored.nextAt !== null);
    const cutoff = stored.nextAt;
    const query = {containerId,sort:{kind:'field',fieldId,direction:'asc'}} as const;
    const due = {kind:'due',fieldId,asOf:cutoff} as const;
    const ids = (q: SemanticRecordQuery) => {
      const page = port.readWindow({query:q,fieldIds:[],limit:3});
      assert.equal(page.kind,'page');
      return page.rows.map(row => row.id);
    };
    expect(ids(query)).toEqual([first,later,missing]);
    expect(ids({...query,sort:{...query.sort,direction:'desc'}})).toEqual([later,first,missing]);
    expect(ids({...query,where:[{kind:'gt',fieldId,value:cutoff}]})).toEqual([later]);
    expect(ids({...query,where:[{kind:'lt',fieldId,value:cutoff}]})).toEqual([]);
    const selected = {...query,where:[due]};
    expect(ids(selected)).toEqual([first]);
    expect(port.count(selected).total).toBe(1);
    const location = port.locate(selected,0);
    assert.ok(location.kind === 'located' && location.cursor);
    expect(port.readWindow({query:{...query,where:[{...due,asOf:cutoff-1}]},fieldIds:[],limit:1,
      start:{kind:'at',cursor:location.cursor}})).toEqual({kind:'repaginate'});
  });
  it('按关系目标身份归组，同名目标独立，多个不可用目标在同一来源只计一次', () => {
    const {port,fields,containerId,otherContainerId,text,links} = arrange();
    const display = fields.create({name:'标注',valueType:'text'}).id;
    const add = (container:string,positionKey:string,values:Record<string,SemanticRecordValue>) => {
      const result = port.write({kind:'create',containerId:container,expectedRevision:0,positionKey,
        cells:Object.fromEntries(Object.entries(values).map(([id,value]) => [id,{value}]))});
      assert.equal(result.kind,'written'); return result.receipt.id;
    };
    const targets = ['甲','乙','丙'].map((value,i) => ({kind:'record' as const,
      id:add(otherContainerId,`a${i}`,{[text]:'同名',[display]:value})}));
    const [one,two,three] = targets;
    const first = add(containerId,'a0',{[links]:{kind:'relation',targets}});
    add(containerId,'a1',{[links]:{kind:'relation',targets:[one]}});
    add(containerId,'a2',{});
    const query = {containerId,sort:{kind:'manual'}} as const;
    const groups = (field?:string) => port.groups(query,links,field).groups;
    expect(groups().filter(g => g.label === '同名')).toHaveLength(3);
    expect(groups(display)).toContainEqual({key:two,count:1,label:'乙'});
    for (const target of [two,three]) expect(port.write({kind:'trash',id:target.id,expectedRevision:1}).kind).toBe('written');
    const unavailable = {kind:'unavailable'} as const;
    expect(groups(display)).toEqual(expect.arrayContaining([{key:one,count:2,label:'甲'},{key:null,count:1},{key:unavailable,count:1}]));
    expect(groups(display)).toHaveLength(3);
    for (const {key,count} of groups()) {
      const selected = {...query,group:{fieldId:links,key}};
      expect(port.count(selected).total).toBe(count);
      const page = port.readWindow({query:selected,limit:10,fieldIds:[]});
      assert.equal(page.kind,'page'); expect(page.rows).toHaveLength(count);
    }
    expect(port.locate({...query,group:{fieldId:links,key:unavailable}},0)).toMatchObject({cursor:{key:first}});
    expect(port.count({...query,group:{fieldId:links,key:two}}).total).toBe(0);
    expect(port.write({kind:'restore',id:two.id,expectedRevision:2}).kind).toBe('written');
    expect(groups(display)).toContainEqual({key:two,count:1,label:'乙'});
    const selected = {...query,group:{fieldId:links,key:unavailable}};
    const prior = port.locate(selected,0);
    assert.ok(prior.kind === 'located' && prior.cursor);
    // 锚点仍在首行，但另一容器的目标回收后第二行也入组，应重新分页。
    expect(port.write({kind:'trash',id:one.id,expectedRevision:1}).kind).toBe('written');
    expect(port.readWindow({query:selected,limit:2,fieldIds:[],start:{kind:'after',cursor:prior.cursor}})).toEqual({kind:'repaginate'});
  });
  function catalog() {
    const { fields, port, containerId, otherContainerId, text, number, links } = arrange();
    const day = fields.create({ name: '交付日', valueType: 'date' }).id;
    const instant = fields.create({ name: '完成时刻', valueType: 'datetime' }).id;
    const note = fields.create({ name: '附言', valueType: 'text' }).id;
    const checked = fields.create({ name: '已审', valueType: 'checkbox' }).id;
    const actor = fields.create({ name: '负责人', valueType: 'actor' }).id;
    const status = fields.create({
      name: '阶段',
      valueType: 'select',
      options: [{ name: '初审' }, { name: '复核' }],
    });
    const classes = fields.create({
      name: '地区',
      valueType: 'multi_select',
      options: [{ name: '东' }, { name: '西' }],
    });
    const [east, west] = classes.options.map(o => o.id);
    const [first, last] = status.options.map(o => o.id);
    const target = { kind: 'document', id: otherContainerId } as const;
    const user = { kind: 'user', id: 'reviewer' } as const;
    const add = (
      positionKey: string,
      values: Record<string, SemanticRecordValue>,
      container = containerId
    ) => {
      const result = port.write({
        kind: 'create',
        expectedRevision: 0,
        containerId: container,
        positionKey,
        cells: Object.fromEntries(Object.entries(values).map(([id, value]) => [id, { value }])),
      });
      assert.equal(result.kind, 'written');
      return result.receipt;
    };
    const red = {
      [status.id]: last,
      [text]: 'Ｒｅｄ',
      [number]: 2,
      [classes.id]: [east, west],
      [day]: '2025-02-28',
      [instant]: '2025-03-01T07:00:00+08:00',
      [actor]: { kind: 'actor', actor: user },
      [links]: { kind: 'relation', targets: [target] },
    } as const;
    const b = add('a1', red),
      a = add('a0', { ...red, [checked]: false }),
      c = add('a2', {
        [status.id]: first,
        [classes.id]: [east],
        [text]: 'Blue',
        [note]: 'red ink',
        [number]: 3,
        [checked]: true,
        [day]: '2025-03-01',
      }),
      d = add('a3', {});
    add('a0', red, otherContainerId);
    const trashed = add('a4', red);
    assert.equal(
      port.write({ kind: 'trash', id: trashed.id, expectedRevision: trashed.revision }).kind,
      'written'
    );
    const query: SemanticRecordQuery = { containerId, sort: { kind: 'manual' } };
    const ids = (q: SemanticRecordQuery) => {
      const page = port.readWindow({ query: q, fieldIds: [], limit: 20 });
      assert.equal(page.kind, 'page');
      return page.rows.map(r => r.id);
    };
    return {
      port,
      query,
      ids,
      a: a.id,
      b: b.id,
      c: c.id,
      d: d.id,
      text,
      number,
      day,
      instant,
      note,
      actor,
      checked,
      classes,
      status,
      east,
      west,
      first,
      last,
      user,
      links,
      target,
    };
  }
  it('按存储值筛选活动样品；空格、未勾选、时区和已回收行各按其含义处理', () => {
    const {
      port,
      query,
      ids,
      a,
      b,
      c,
      d,
      text,
      number,
      day,
      instant,
      actor,
      checked,
      classes,
      status,
      east,
      west,
      first,
      user,
      links,
      target,
    } = catalog();
    const cases: [SemanticRecordCondition, string[]][] = [
      [{ kind: 'equals', fieldId: text, value: 'RED' }, [a, b]],
      [{ kind: 'not_equals', fieldId: text, value: 'Blue' }, [a, b, d]],
      [{ kind: 'contains', fieldId: text, value: 'ＥＤ' }, [a, b]],
      [{ kind: 'not_contains', fieldId: text, value: 'red' }, [c, d]],
      [{ kind: 'empty', fieldId: text }, [d]],
      [{ kind: 'not_empty', fieldId: text }, [a, b, c]],
      [{ kind: 'between', fieldId: number, min: 2, max: 2 }, [a, b]],
      [{ kind: 'gt', fieldId: number, value: 2 }, [c]],
      [{ kind: 'lt', fieldId: number, value: 3 }, [a, b]],
      [{ kind: 'not_equals', fieldId: number, value: 2 }, [c, d]],
      [{ kind: 'empty', fieldId: number }, [d]],
      [{ kind: 'gt', fieldId: day, value: '2025-02-28' }, [c]],
      [{ kind: 'between', fieldId: day, min: '2025-02-28', max: '2025-03-01' }, [a, b, c]],
      [{ kind: 'equals', fieldId: instant, value: '2025-02-28T23:00:00Z' }, [a, b]],
      [{ kind: 'equals', fieldId: checked, value: false }, [a]],
      [{ kind: 'checked', fieldId: checked, value: false }, [a, b, d]],
      [{ kind: 'any_of', fieldId: status.id, optionIds: [first] }, [c]],
      [{ kind: 'none_of', fieldId: status.id, optionIds: [first] }, [a, b, d]],
      [{ kind: 'any_of', fieldId: classes.id, optionIds: [east, west] }, [a, b, c]],
      [{ kind: 'none_of', fieldId: classes.id, optionIds: [west] }, [c, d]],
      [{ kind: 'empty', fieldId: classes.id }, [d]],
      [{ kind: 'actor_is', fieldId: actor, actor: user }, [a, b]],
      [{ kind: 'empty', fieldId: actor }, [c, d]],
      [{ kind: 'references', fieldId: links, target }, [a, b]],
      [{ kind: 'empty', fieldId: links }, [c, d]],
    ];
    for (const [term, expected] of cases) {
      const selection = { ...query, where: [term] };
      expect(ids(selection), term.kind).toEqual(expected);
      expect(port.count(selection).total).toBe(expected.length);
    }
    const invalid = {
      ...query,
      where: [{ kind: 'contains', fieldId: number, value: '2' }],
    } as const;
    expect(port.readWindow({ query: invalid, fieldIds: [], limit: 1 })).toEqual({
      kind: 'invalid_query',
    });
    expect(port.locate(invalid, 0)).toEqual({ kind: 'invalid_query' });
    expect(() => port.count(invalid)).toThrow();
  });
  it('相同阶段的样品按价格倒序、名称升序排列，拖动同价同名行仅改变并列次序', () => {
    const { port, query, ids, a, b, c, d, text, number, status, last, day, instant, checked } =
      catalog();
    const add = (positionKey: string, price: number | null, label: string) => {
      const result = port.write({
        kind: 'create',
        containerId: query.containerId,
        expectedRevision: 0,
        positionKey,
        cells: {
          [status.id]: { value: last },
          [number]: { value: price },
          [text]: { value: label },
        },
      });
      assert.equal(result.kind, 'written');
      return result.receipt.id;
    };
    const high = add('a5', 9, 'Z'),
      early = add('a6', 2, 'A'),
      missing = add('a7', null, 'A');
    const sorted: SemanticRecordQuery = {
      ...query,
      sort: {
        kind: 'fields',
        fields: [
          { fieldId: status.id, direction: 'asc' },
          { fieldId: number, direction: 'desc' },
          { fieldId: text, direction: 'asc' },
        ],
      },
    };
    const sequence = [c, high, early, a, b, missing, d];
    expect(ids(sorted)).toEqual(sequence);
    const page = port.readWindow({ query: sorted, limit: 2, fieldIds: [] });
    assert(page.kind === 'page' && page.last);
    const next = port.readWindow({
      query: sorted,
      limit: 4,
      fieldIds: [],
      start: { kind: 'after', cursor: page.last },
    });
    assert(next.kind === 'page' && next.first);
    expect(next.rows.map(r => r.id)).toEqual(sequence.slice(2, 6));
    const prev = port.readWindow({
      query: sorted,
      limit: 5,
      fieldIds: [],
      start: { kind: 'before', cursor: next.first },
    });
    assert.equal(prev.kind, 'page');
    expect(prev.rows.map(r => r.id)).toEqual(sequence.slice(0, 2));
    const move = port.write({ kind: 'move', id: b, expectedRevision: 1, positionKey: 'Zz' });
    assert.equal(move.kind, 'written');
    expect(
      port.readWindow({
        query: sorted,
        fieldIds: [],
        limit: 2,
        start: { kind: 'at', cursor: page.last },
      })
    ).toEqual({ kind: 'repaginate' });
    expect(ids(sorted)).toEqual([c, high, early, b, a, missing, d]);
    const filter: SemanticRecordQuery = {
      ...sorted,
      where: {
        kind: 'all',
        terms: [
          { kind: 'not_empty', fieldId: day },
          {
            kind: 'any',
            terms: [
              { kind: 'checked', fieldId: checked, value: true },
              { kind: 'gt', fieldId: number, value: 8 },
            ],
          },
        ],
      },
    };
    expect(ids(filter)).toEqual([c]);
    for (const id of [text, day, instant, checked, number, status.id]) {
      const groups = port.groups(query, id).groups;
      expect(groups.reduce((n, g) => n + g.count, 0)).toBe(7);
      for (const { key, count } of groups)
        expect(ids({ ...sorted, group: { fieldId: id, key } })).toHaveLength(count);
    }
  });
  it('折叠筛选组并按三列翻页，按显示序号查找多个文本格；多选组内的计数、定位、断言一致', () => {
    const { port, query, ids, a, b, c, d, text, note, number, day, classes, status, east, west } =
      catalog();
    const q: SemanticRecordQuery = {
      ...query,
      where: {
        kind: 'any',
        terms: [
          { kind: 'empty', fieldId: day },
          {
            kind: 'all',
            terms: [
              { kind: 'not_empty', fieldId: text },
              { kind: 'gt', fieldId: number, value: 0 },
            ],
          },
        ],
      },
      sort: {
        kind: 'fields',
        fields: [
          { fieldId: status.id, direction: 'asc' },
          { fieldId: number, direction: 'desc' },
          { fieldId: text, direction: 'asc' },
        ],
      },
    };
    expect(ids(q)).toEqual([c, a, b, d]);
    const result = port.groups(q, classes.id);
    expect(result.groups).toEqual([
      { key: east, count: 3 },
      { key: west, count: 2 },
      { key: null, count: 1 },
    ]);
    for (const { key, count } of result.groups) {
      const selected = { ...q, group: { fieldId: classes.id, key } };
      const expected = key === east ? [c, a, b] : key === west ? [a, b] : [d];
      expect(port.count(selected)).toEqual({ version: result.version, total: count });
      expect(ids(selected)).toEqual(expected);
      for (const [i, id] of expected.entries()) {
        const location = port.locate(selected, i);
        assert(location.kind === 'located' && location.cursor);
        const req = { query: selected, fieldIds: [text], limit: 1 };
        const at = port.readWindow({ ...req, start: { kind: 'at', cursor: location.cursor } });
        assert(at.kind === 'page' && at.first);
        expect(at.rows[0].id).toBe(id);
        const before = port.readWindow({ ...req, start: { kind: 'before', cursor: at.first } });
        assert.equal(before.kind, 'page');
        expect(before.rows.map(r => r.id)).toEqual(expected.slice(Math.max(0, i - 1), i));
      }
    }
    const search = { fieldIds: [text, note], text: 'rＥd', fromIndex: 0, limit: 2 };
    expect(port.find(q, search)).toEqual({ indices: [0, 1], version: result.version });
    expect(port.find(q, { ...search, fromIndex: 2 }).indices).toEqual([2]);
    const selected = { ...q, group: { fieldId: classes.id, key: west } };
    expect(port.find(selected, search).indices).toEqual([0, 1]);
    expect(
      port.write(
        { kind: 'set', id: d, expectedRevision: 1, cells: {} },
        { assertions: [{ kind: 'query_count', query: selected, expectedCount: 1 }] }
      )
    ).toEqual({ kind: 'assertion_failed', assertionIndex: 0, actual: 2 });
    expect(
      port.locate(
        {
          ...q,
          sort: {
            kind: 'fields',
            fields: Array.from({ length: 4 }, () => ({ fieldId: text, direction: 'asc' })),
          },
        },
        0
      )
    ).toEqual({ kind: 'invalid_query' });
  });
}

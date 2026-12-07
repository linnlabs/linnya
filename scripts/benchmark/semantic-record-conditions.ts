import assert from 'node:assert/strict';
import type {
  SemanticRecordCondition,
  SemanticRecordPort,
  SemanticRecordQuery,
  SemanticRecordValue,
} from '@linnya/plugin-host-contract/backend/semanticRecords';

export const conditionFieldTypes = [
  'date',
  'datetime',
  'checkbox',
  'select',
  'multi_select',
  'actor',
  'object_refs',
  'schedule',
] as const;
export const benchOptions = [
  { id: 'x', name: '东' },
  { id: 'y', name: '西' },
];
export function conditionCells(index: number): Record<string, SemanticRecordValue> {
  if (index % 8 === 0) return {};
  const day = `2026-12-${String((index % 28) + 1).padStart(2, '0')}`;
  return {
    f012: day,
    f019: {kind:'schedule',schedule:{kind:'daily',time:'12:00'},nextAt:index%31 ? 1_800_000_000_000+index*1000 : null},
    f013: day + 'T10:00:00Z',
    f014: index % 2 === 0,
    f015: index % 3 ? 'x' : 'y',
    f016: index % 3 ? ['x'] : ['x', 'y'],
    f017: { kind: 'actor', actor: { kind: 'user', id: `u${index % 13}` } },
    ...(index % 5 === 0
      ? { f018: { kind: 'relation', targets: [{ kind: 'document', id: 'book' },{kind:'record',id:`r${String((index/5)%300).padStart(6,'0')}` }] } as const }
      : {}),
  };
}
export function benchmarkRecordConditions(
  reader: Pick<SemanticRecordPort, 'count' | 'readWindow' | 'groups' | 'find' | 'locate'>
) {
  const manual: SemanticRecordQuery = { containerId: 'book', sort: { kind: 'manual' } };
  const sorted: SemanticRecordQuery = {
    ...manual,
    sort: {
      kind: 'fields',
      fields: [
        { fieldId: 'f015', direction: 'asc' },
        { fieldId: 'f000', direction: 'desc' },
        { fieldId: 'f012', direction: 'asc' },
      ],
    },
  };
  function measure(name: string, read: () => number) {
    const samples: number[] = [];
    let result = 0;
    for (let i = 0; i < 23; i++) {
      const start = performance.now();
      result = read();
      if (i >= 3) samples.push(performance.now() - start);
    }
    samples.sort((a, b) => a - b);
    console.log(JSON.stringify({ name, result, p50: samples[9], p95: samples[18] }));
  }
  const cases: SemanticRecordCondition[] = [
    { kind: 'equals', fieldId: 'f001', value: '样品-1-341' },
    { kind: 'contains', fieldId: 'f001', value: '341' },
    { kind: 'not_contains', fieldId: 'f001', value: '341' },
    { kind: 'between', fieldId: 'f000', min: 50, max: 100 },
    { kind: 'empty', fieldId: 'f012' },
    { kind: 'gt', fieldId: 'f012', value: '2026-12-15' },
    { kind: 'lt', fieldId: 'f013', value: '2026-12-15T10:00:00Z' },
    { kind: 'checked', fieldId: 'f014', value: false },
    { kind: 'any_of', fieldId: 'f015', optionIds: ['x'] },
    { kind: 'none_of', fieldId: 'f016', optionIds: ['y'] },
    { kind: 'actor_is', fieldId: 'f017', actor: { kind: 'user', id: 'u5' } },
    { kind: 'references', fieldId: 'f018', target: { kind: 'document', id: 'book' } },
    { kind:'due',fieldId:'f019',asOf:1_800_050_000_000 },
    { kind:'gt',fieldId:'f019',value:1_800_050_000_000 },
    { kind:'lt',fieldId:'f019',value:1_800_050_000_000 },
  ];
  measure('schedule sorted window', () => {
    const page = reader.readWindow({query:{...manual,sort:{kind:'field',fieldId:'f019',direction:'asc'}},limit:200,fieldIds:[]});
    assert.equal(page.kind,'page');
    return page.rows.length;
  });
  for (const term of cases)
    measure(`${term.fieldId} ${term.kind}`, () => reader.count({ ...manual, where: [term] }).total);
  measure(
    'nested conditions',
    () =>
      reader.count({
        ...manual,
        where: { kind: 'all', terms: [cases[3], { kind: 'any', terms: [cases[1], cases[11]] }] },
      }).total
  );
  measure('three-field window', () => {
    const page = reader.readWindow({ query: sorted, fieldIds: ['f001', 'f000'], limit: 200 });
    assert.equal(page.kind, 'page');
    return page.rows.length;
  });
  measure('relation groups', () => reader.groups(manual,'f018','f001').groups.length);
  measure('relation group count', () => reader.count({...manual,group:{fieldId:'f018',key:{kind:'record',id:'r000001'}}}).total);
  measure('unavailable targets', () => reader.count({...manual,group:{fieldId:'f018',key:{kind:'unavailable'}}}).total);
  measure('groups', () => reader.groups(manual, 'f016').groups.length);
  measure('locate in group', () => {
    const hit = reader.locate({ ...sorted, group: { fieldId: 'f016', key: 'y' } }, 10000);
    assert(hit.kind === 'located' && hit.cursor);
    return 10000;
  });
  measure(
    'find next',
    () =>
      reader.find(sorted, { fieldIds: ['f001', 'f002'], text: '341', fromIndex: 10000, limit: 25 })
        .indices.length
  );
}

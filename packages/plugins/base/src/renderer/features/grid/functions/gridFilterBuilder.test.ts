import { validateRecordCondition } from '@app/schemas/semantic-field-values';
import {
  BASE_COLUMN_QUERY_CAPABILITIES,
  type BaseColumnTypeId,
  type BaseFilter,
} from '@plugin/base/shared';
import { describe, expect, it } from 'vitest';
import type { BaseGridColumn } from '../definitions/gridTypes';
import { filterSchema } from '../../../../shared/features/rowWindow/conditions';
import {
  buildFilterFromDrafts,
  compileFilterDraftEntry,
  compileFilterDraftToCondition,
  conditionToFilterDraft,
  createFilterDraftForColumn,
  decomposeFilterToDrafts,
  getAvailableFilterOperatorsForColumn,
  switchFilterDraftField,
  switchFilterDraftOperator,
} from './gridFilterBuilder';
import { countFilterConditions, formatRelativeDateSummary } from './gridViewQuery';

const STORAGE_BY_TYPE: Readonly<Record<BaseColumnTypeId, Parameters<typeof validateRecordCondition>[0]['valueType']>> = {
  text: 'text',
  url: 'url',
  number: 'number',
  date: 'date',
  datetime: 'datetime',
  checkbox: 'checkbox',
  select: 'select',
  status: 'select',
  multi_select: 'multi_select',
  relation: 'object_refs',
  assignee: 'actor',
  image: 'asset_refs',
  recurrence: 'schedule',
};

const ALL_COLUMNS: readonly BaseGridColumn[] = [
  { id: 'c_text', label: '标题', type: 'text', width: 160 },
  { id: 'c_url', label: '网址', type: 'url', width: 160 },
  { id: 'c_num', label: '金额', type: 'number', width: 120 },
  { id: 'c_date', label: '日期', type: 'date', width: 120 },
  { id: 'c_dt', label: '时刻', type: 'datetime', width: 150 },
  { id: 'c_chk', label: '复核', type: 'checkbox', width: 80 },
  {
    id: 'c_sel',
    label: '优先级',
    type: 'select',
    width: 110,
    options: [
      { id: 'p_high', name: '高', color: 'red' },
      { id: 'p_low', name: '低', color: 'gray' },
    ],
  },
  {
    id: 'c_status',
    label: '状态',
    type: 'status',
    width: 120,
    options: [
      { id: 'st_todo', name: '待办', category: 'todo', color: 'gray' },
      { id: 'st_doing', name: '进行中', category: 'doing', color: 'blue' },
      { id: 'st_done', name: '已完成', category: 'done', color: 'green' },
    ],
  },
  {
    id: 'c_tags',
    label: '标签',
    type: 'multi_select',
    width: 140,
    options: [
      { id: 't_core', name: '核心', color: 'blue' },
      { id: 't_urgent', name: '加急', color: 'red' },
    ],
  },
  { id: 'c_rel', label: '关联', type: 'relation', width: 150 },
  { id: 'c_actor', label: '负责人', type: 'assignee', width: 130 },
  { id: 'c_img', label: '配图', type: 'image', width: 120 },
  { id: 'c_sched', label: '周期', type: 'recurrence', width: 150 },
];

describe('gridFilterBuilder', () => {
  it('compiles every supported operator across all 13 column types into valid backend SemanticRecordConditions', () => {
    const fixedNow = new Date(2026, 11, 10, 9, 30, 0, 0).getTime();

    for (const col of ALL_COLUMNS) {
      const capabilities = BASE_COLUMN_QUERY_CAPABILITIES[col.type].comparisons;
      for (const op of capabilities) {
        let draft = switchFilterDraftOperator(
          createFilterDraftForColumn(col, 'd1', fixedNow),
          col,
          op,
          fixedNow
        );
        if (col.type === 'text' || col.type === 'url') {
          draft = { ...draft, textValue: '示例' };
        } else if (col.type === 'number') {
          draft = { ...draft, textValue: '42.5', minText: '10', maxText: '100' };
        } else if (col.type === 'date') {
          draft = { ...draft, textValue: '2026-12-10', minText: '2026-12-01', maxText: '2026-12-31' };
        } else if (col.type === 'datetime') {
          draft = {
            ...draft,
            textValue: '2026-12-10 09:30',
            minText: '2026-12-01 08:00',
            maxText: '2026-12-31 18:00',
          };
        } else if (col.type === 'relation') {
          draft = { ...draft, targetKind: 'record', targetId: 'row_target_1' };
        } else if (col.type === 'assignee') {
          draft = { ...draft, actorKind: 'agent', actorId: 'writer-agent' };
        } else if (col.type === 'recurrence') {
          draft = { ...draft, textValue: '2026-12-20 10:00' };
        }

        const compiled = compileFilterDraftToCondition(draft, col);
        expect(compiled.ok, `${col.type}.${op} should compile`).toBe(true);
        if (!compiled.ok) continue;

        expect(() =>
          validateRecordCondition(
            {
              valueType: STORAGE_BY_TYPE[col.type],
              options: (col.options ?? []).map(o => ({ id: o.id ?? o.name, name: o.name })),
            },
            compiled.condition
          )
        ).not.toThrow();

        // 往返解码回草稿后重新编译结果一致
        const roundTripped = conditionToFilterDraft(compiled.condition, col, 'd2', fixedNow);
        const recompiled = compileFilterDraftToCondition(roundTripped, col);
        expect(recompiled).toEqual(compiled);
      }
    }
  });

  it('rejects incomplete or inverted between ranges instead of emitting invalid queries', () => {
    const numCol = ALL_COLUMNS.find(c => c.id === 'c_num')!;
    const dateCol = ALL_COLUMNS.find(c => c.id === 'c_date')!;
    const tagsCol = ALL_COLUMNS.find(c => c.id === 'c_tags')!;

    const invertedNum = {
      ...switchFilterDraftOperator(createFilterDraftForColumn(numCol, 'n1'), numCol, 'between'),
      minText: '100',
      maxText: '20',
    };
    expect(compileFilterDraftToCondition(invertedNum, numCol).ok).toBe(false);

    const invertedDate = {
      ...switchFilterDraftOperator(createFilterDraftForColumn(dateCol, 'dt1'), dateCol, 'between'),
      minText: '2026-12-20',
      maxText: '2026-12-10',
    };
    expect(compileFilterDraftToCondition(invertedDate, dateCol).ok).toBe(false);

    const emptyMulti = {
      ...switchFilterDraftOperator(createFilterDraftForColumn(tagsCol, 't1'), tagsCol, 'any_of'),
      optionIds: [],
    };
    expect(compileFilterDraftToCondition(emptyMulti, tagsCol).ok).toBe(false);
  });

  it('preserves nested condition groups when decomposing and rebuilding BaseFilter', () => {
    const source: BaseFilter = {
      kind: 'all',
      terms: [
        {
          kind: 'any',
          terms: [
            { kind: 'equals', fieldId: 'c_status', value: 'st_todo' },
            { kind: 'equals', fieldId: 'c_status', value: 'st_doing' },
          ],
        },
        { kind: 'gt', fieldId: 'c_num', value: 50 },
      ],
    };

    let seq = 0;
    const decomposed = decomposeFilterToDrafts(source, ALL_COLUMNS, () => `d_${++seq}`);
    expect(decomposed.preservedGroups).toHaveLength(1);
    expect(decomposed.drafts).toHaveLength(1);
    expect(decomposed.drafts[0]).toMatchObject({ fieldId: 'c_num', kind: 'gt', textValue: '50' });

    const imgCol = ALL_COLUMNS.find(c => c.id === 'c_img')!;
    const addedImage = createFilterDraftForColumn(imgCol, 'd_img');
    const switched = switchFilterDraftField(decomposed.drafts[0], imgCol);
    expect(switched.kind).toBe('not_empty');

    const rebuilt = buildFilterFromDrafts(
      'any',
      [...decomposed.drafts, addedImage],
      decomposed.preservedGroups,
      ALL_COLUMNS
    );
    expect(rebuilt).toEqual({
      kind: 'any',
      terms: [
        source.terms[0],
        { kind: 'gt', fieldId: 'c_num', value: 50 },
        { kind: 'not_empty', fieldId: 'c_img' },
      ],
    });
  });

  it('supports relative date operators for date and datetime columns and round-trips through filterSchema', () => {
    const dateCol = ALL_COLUMNS.find(c => c.id === 'c_date')!;
    const dtCol = ALL_COLUMNS.find(c => c.id === 'c_dt')!;
    const textCol = ALL_COLUMNS.find(c => c.id === 'c_text')!;

    expect(getAvailableFilterOperatorsForColumn(dateCol.type)).toEqual(
      expect.arrayContaining([
        'relative:today',
        'relative:this_week',
        'relative:this_month',
        'relative:overdue',
        'relative:next_days',
        'relative:past_days',
      ])
    );
    expect(getAvailableFilterOperatorsForColumn(dtCol.type)).toContain('relative:next_days');
    expect(getAvailableFilterOperatorsForColumn(textCol.type)).not.toContain('relative:today');

    const saved: BaseFilter = {
      kind: 'all',
      terms: [
        {
          kind: 'any',
          terms: [{ kind: 'equals', fieldId: 'c_status', value: 'st_todo' }],
          relativeDates: [{ fieldId: 'c_dt', period: 'overdue' }],
        },
      ],
      relativeDates: [
        { fieldId: 'c_date', period: 'next_days', days: 7 },
        { fieldId: 'c_dt', period: 'this_week' },
      ],
    };

    expect(countFilterConditions(saved)).toBe(4);
    expect(formatRelativeDateSummary({ fieldId: 'c_date', period: 'next_days', days: 7 }, dateCol)).toBe(
      '日期 未来 7 天内'
    );
    expect(formatRelativeDateSummary({ fieldId: 'c_dt', period: 'overdue' }, dtCol)).toBe('时刻 已过期');

    let seq = 0;
    const decomposed = decomposeFilterToDrafts(saved, ALL_COLUMNS, () => `r_${++seq}`);
    expect(decomposed.preservedGroups).toHaveLength(1);
    expect(decomposed.preservedGroups[0]?.relativeDates).toEqual([
      { fieldId: 'c_dt', period: 'overdue' },
    ]);
    expect(decomposed.drafts).toHaveLength(2);
    expect(decomposed.drafts[0]).toMatchObject({
      fieldId: 'c_date',
      kind: 'relative:next_days',
      relativeDaysText: '7',
    });
    expect(decomposed.drafts[1]).toMatchObject({
      fieldId: 'c_dt',
      kind: 'relative:this_week',
    });

    // 非法天数（0、负数、小数、空串）不得编译为非法查询。
    expect(
      compileFilterDraftEntry({ ...decomposed.drafts[0], relativeDaysText: '0' }, dateCol).ok
    ).toBe(false);
    expect(
      compileFilterDraftEntry({ ...decomposed.drafts[0], relativeDaysText: '3.5' }, dateCol).ok
    ).toBe(false);
    expect(
      compileFilterDraftEntry({ ...decomposed.drafts[0], relativeDaysText: '' }, dateCol).ok
    ).toBe(false);

    const edited = [
      { ...decomposed.drafts[0], relativeDaysText: '14' },
      switchFilterDraftOperator(decomposed.drafts[1], dtCol, 'relative:past_days'),
    ];
    const rebuilt = buildFilterFromDrafts(
      'any',
      edited,
      decomposed.preservedGroups,
      ALL_COLUMNS,
      undefined,
      { includeEmptyRelativeDates: true }
    );
    expect(() => filterSchema.parse(rebuilt)).not.toThrow();
    expect(rebuilt).toEqual({
      kind: 'any',
      terms: saved.terms,
      relativeDates: [
        { fieldId: 'c_date', period: 'next_days', days: 14 },
        { fieldId: 'c_dt', period: 'past_days', days: 7 },
      ],
    });

    // 清空根相对日期时显式输出空数组以覆盖已保存条件。
    const cleared = buildFilterFromDrafts('all', [], [], ALL_COLUMNS, undefined, {
      includeEmptyRelativeDates: true,
    });
    expect(() => filterSchema.parse(cleared)).not.toThrow();
    expect(cleared).toEqual({ kind: 'all', terms: [], relativeDates: [] });
  });
});

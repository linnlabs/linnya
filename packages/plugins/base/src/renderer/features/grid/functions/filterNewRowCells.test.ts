import { describe, expect, it } from 'vitest';
import type { BaseGridColumn } from '../definitions/gridTypes';
import type { BaseFilter } from '@plugin/base/shared';
import { buildFilterNewRowCells } from './filterNewRowCells';

const TODAY = new Date(2026, 11, 10);

const columns: readonly BaseGridColumn[] = [
  { id: 'title', label: '标题', type: 'text', width: 180 },
  { id: 'status', label: '状态', type: 'status', width: 120, options: [
    { id: 'st_todo', name: '待办', category: 'todo' },
    { id: 'st_doing', name: '进行中', category: 'doing' },
  ] },
  { id: 'choice', label: '渠道', type: 'select', width: 120, options: [
    { id: 'ch_a', name: '甲' },
    { id: 'ch_b', name: '乙' },
  ] },
  { id: 'tags', label: '分类', type: 'multi_select', width: 140, options: [
    { id: 'tag_a', name: 'A' },
    { id: 'tag_b', name: 'B' },
  ] },
  { id: 'amount', label: '金额', type: 'number', width: 120 },
  { id: 'day', label: '日期', type: 'date', width: 120 },
  { id: 'at', label: '时刻', type: 'datetime', width: 160 },
  { id: 'done', label: '完成', type: 'checkbox', width: 80 },
  { id: 'link', label: '关联', type: 'relation', width: 160 },
  { id: 'owner', label: '负责人', type: 'assignee', width: 140 },
  { id: 'code', label: '编号', type: 'autonumber', width: 120 },
  { id: 'changed', label: '修改时间', type: 'modified_time', width: 160 },
  { id: 'editor', label: '修改人', type: 'modified_by', width: 140 },
  { id: 'summary', label: '摘要', type: 'text', width: 160, readonly: true },
  { id: 'ai', label: '生成', type: 'text', width: 160, generation: {
    revision: 1,
    settings: { kind: 'text', template: '{{1}}', inputColumnIds: ['title'] },
  } },
  { id: 'serial', label: '唯一样本', type: 'text', width: 160, unique: true },
  { id: 'hidden_status', label: '隐藏状态', type: 'status', width: 120, options: [
    { id: 'hs_1', name: '一' },
  ] },
];

type Term = BaseFilter['terms'][number];
function all(terms: readonly Term[]): BaseFilter {
  return { kind: 'all', terms };
}

describe('buildFilterNewRowCells', () => {
  it('fills deterministic scalars, choices, relations, actors and dates while skipping uncertain conditions', () => {
    expect(buildFilterNewRowCells({
      filter: all([
        { kind: 'equals', fieldId: 'status', value: 'st_todo' },
        { kind: 'equals', fieldId: 'choice', value: 'ch_b' },
        { kind: 'equals', fieldId: 'amount', value: 42 },
        { kind: 'equals', fieldId: 'day', value: '2026-12-11' },
        { kind: 'equals', fieldId: 'at', value: '2026-12-11T09:30:00+08:00' },
        { kind: 'equals', fieldId: 'done', value: false },
        { kind: 'equals', fieldId: 'title', value: '任务A' },
        { kind: 'checked', fieldId: 'done', value: true },
      ]),
      columns,
      today: TODAY,
    })).toEqual({
      status: 'st_todo',
      choice: 'ch_b',
      amount: 42,
      day: '2026-12-11',
      at: '2026-12-11T09:30:00+08:00',
      // equals false 与 checked true 同列冲突，完成列不填。
      title: '任务A',
    });

    expect(buildFilterNewRowCells({
      filter: all([
        { kind: 'any_of', fieldId: 'status', optionIds: ['st_doing'] },
        { kind: 'any_of', fieldId: 'tags', optionIds: ['tag_a'] },
        { kind: 'references', fieldId: 'link', target: { kind: 'record', id: 'rec_1' } },
        { kind: 'actor_is', fieldId: 'owner', actor: { kind: 'agent', id: 'writer' } },
        { kind: 'checked', fieldId: 'done', value: true },
        { kind: 'contains', fieldId: 'title', value: 'A' },
        { kind: 'between', fieldId: 'amount', min: 1, max: 9 },
        { kind: 'not_equals', fieldId: 'choice', value: 'ch_a' },
        { kind: 'none_of', fieldId: 'tags', optionIds: ['tag_b'] },
        { kind: 'any_of', fieldId: 'status', optionIds: ['st_todo', 'st_doing'] },
      ]),
      columns,
      today: TODAY,
    })).toEqual({
      status: 'st_doing',
      tags: ['tag_a'],
      link: { kind: 'relation', targets: [{ kind: 'record', id: 'rec_1' }] },
      owner: { kind: 'actor', actor: { kind: 'agent', id: 'writer' } },
      done: true,
    });

    expect(buildFilterNewRowCells({
      filter: all([
        { kind: 'actor_is', fieldId: 'owner', actor: { kind: 'external' } },
      ]),
      columns,
      today: TODAY,
    })).toEqual({ owner: { kind: 'actor', actor: { kind: 'external' } } });

    expect(buildFilterNewRowCells({
      filter: all([
        { kind: 'checked', fieldId: 'done', value: false },
        { kind: 'equals', fieldId: 'title', value: '' },
        { kind: 'empty', fieldId: 'amount' },
        { kind: 'not_empty', fieldId: 'day' },
      ]),
      columns,
      today: TODAY,
    })).toEqual({ title: '' });
  });

  it('expands root all, all subgroups and single-item any, and skips other any groups', () => {
    expect(buildFilterNewRowCells({
      filter: {
        kind: 'all',
        terms: [
          { kind: 'equals', fieldId: 'status', value: 'st_todo' },
          {
            kind: 'all',
            terms: [{ kind: 'equals', fieldId: 'choice', value: 'ch_a' }],
          },
          {
            kind: 'any',
            terms: [{ kind: 'equals', fieldId: 'amount', value: 7 }],
          },
          {
            kind: 'any',
            terms: [
              { kind: 'equals', fieldId: 'title', value: '一定是这个' },
              { kind: 'equals', fieldId: 'title', value: '或者这个' },
            ],
          },
        ],
      },
      columns,
      today: TODAY,
    })).toEqual({ status: 'st_todo', choice: 'ch_a', amount: 7 });

    expect(buildFilterNewRowCells({
      filter: {
        kind: 'any',
        terms: [
          { kind: 'equals', fieldId: 'status', value: 'st_todo' },
          { kind: 'equals', fieldId: 'choice', value: 'ch_a' },
        ],
      },
      columns,
      today: TODAY,
    })).toEqual({});

    expect(buildFilterNewRowCells({
      filter: {
        kind: 'any',
        terms: [{ kind: 'equals', fieldId: 'status', value: 'st_todo' }],
      },
      columns,
      today: TODAY,
    })).toEqual({ status: 'st_todo' });
  });

  it('fills relative today only for date columns and keeps hidden columns available', () => {
    expect(buildFilterNewRowCells({
      filter: {
        kind: 'all',
        terms: [{ kind: 'equals', fieldId: 'hidden_status', value: 'hs_1' }],
        relativeDates: [
          { fieldId: 'day', period: 'today' },
          { fieldId: 'at', period: 'today' },
          { fieldId: 'day', period: 'next_days', days: 3 },
        ],
      },
      columns,
      today: TODAY,
    })).toEqual({ hidden_status: 'hs_1', day: '2026-12-10' });

    expect(buildFilterNewRowCells({
      filter: {
        kind: 'any',
        terms: [],
        relativeDates: [{ fieldId: 'day', period: 'today' }],
      },
      columns,
      today: TODAY,
    })).toEqual({ day: '2026-12-10' });
  });

  it('upgrades legacy match/conditions filters and skips ambiguous legacy ranges', () => {
    expect(buildFilterNewRowCells({
      filter: {
        match: 'all',
        conditions: [
          { field: 'status', op: 'eq', value: 'st_todo' },
          { field: 'done', op: 'eq', value: true },
          { field: 'amount', op: 'gte', value: 10 },
        ],
      },
      columns,
      today: TODAY,
    })).toEqual({ status: 'st_todo', done: true });
  });

  it('omits conflicting values for one column and protects readonly, generated, system and unique columns', () => {
    expect(buildFilterNewRowCells({
      filter: all([
        { kind: 'equals', fieldId: 'status', value: 'st_todo' },
        { kind: 'any_of', fieldId: 'status', optionIds: ['st_doing'] },
        { kind: 'equals', fieldId: 'title', value: 'A' },
        { kind: 'equals', fieldId: 'title', value: 'A' },
        { kind: 'equals', fieldId: 'code', value: 5 },
        { kind: 'equals', fieldId: 'changed', value: '2026-12-01T00:00:00Z' },
        { kind: 'actor_is', fieldId: 'editor', actor: { kind: 'user', id: 'local' } },
        { kind: 'equals', fieldId: 'summary', value: '摘要' },
        { kind: 'equals', fieldId: 'ai', value: 'AI' },
        { kind: 'equals', fieldId: 'serial', value: 'S-1' },
        { kind: 'any_of', fieldId: 'status', optionIds: ['st_todo'] },
      ]),
      columns,
      today: TODAY,
    })).toEqual({ title: 'A' });
  });
});

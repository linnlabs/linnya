import { formatHistoryDateTime } from '@app/schemas';
import type { JsonValue } from '@app/schemas';
import { createSemanticRecordTestRuntime } from '@linnya/plugin-host-contract/backend/semanticRecordTestRuntime';
import type { SemanticRecordCellWrite } from '@plugin/backend/semanticRecords';
import { expect, it, vi } from 'vitest';
import {
  BASE_COLUMN_TYPE_IDS,
  type BaseColumnTypeId,
} from '../../../../shared/definitions/columnTypes';
import { baseColumnTypes, convertBaseCell, type ConversionColumn } from '..';

const options = [
  { id: 'z', label: '待审' },
  { id: 'a', label: '通过' },
];
const column = (type: BaseColumnTypeId): ConversionColumn => ({ columnId: 'field', type, options });
const recordsForTest = () =>
  createSemanticRecordTestRuntime({
    projectId: 'project',
    documents: [{ id: 'table', container: true, revision: 1, inTrash: false }],
    agentIds: ['reviewer'],
    assetIds: ['cover', 'proof'],
  });

type Sample = { value: JsonValue; text: string; key: string | number | null };
const samples: Record<BaseColumnTypeId, Sample> = {
  text: { value: 'ＡBC', text: 'ＡBC', key: 'abc' },
  number: { value: 0, text: '0', key: 0 },
  date: { value: '2028-02-29', text: '2028-02-29', key: '2028-02-29' },
  datetime: {
    value: '2026-12-01T08:00:00.001+08:00',
    text: '2026-12-01T08:00:00.001+08:00',
    key: Date.UTC(2026, 11, 1, 0, 0, 0, 1),
  },
  checkbox: { value: false, text: '否', key: 0 },
  select: { value: 'z', text: '待审', key: 0 },
  multi_select: { value: ['a', 'z'], text: '通过、待审', key: null },
  url: {
    value: 'https://example.org/Work',
    text: 'https://example.org/Work',
    key: 'https://example.org/work',
  },
  status: { value: 'a', text: '通过', key: 1 },
  relation: {
    value: { kind: 'relation', targets: [{ kind: 'document', id: 'table' }] },
    text: '文档 table',
    key: null,
  },
  image: {
    value: { kind: 'assets', assetIds: ['cover', 'proof'], selectedAssetId: 'proof' },
    text: 'cover、proof（选定）',
    key: null,
  },
  assignee: {
    value: { kind: 'actor', actor: { kind: 'agent', id: 'reviewer' } },
    text: 'Agent reviewer',
    key: 'agent:reviewer',
  },
  recurrence: {
    value: {
      kind: 'schedule',
      schedule: { kind: 'monthly', day: 'last', time: '09:00' },
      nextAt: null,
    },
    text: '每月最后一天 09:00',
    key: null,
  },
};

it('round-trips all columns on a review record and projects names, order and instants from stored values', ({
  onTestFinished,
}) => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(new Date(2028, 1, 1, 12).getTime());
  onTestFinished(() => clock.mockRestore());
  const nextAt = new Date(2028, 1, 29, 9).getTime();
  const records = recordsForTest();
  const cells: Record<string, SemanticRecordCellWrite> = {};
  for (const id of BASE_COLUMN_TYPE_IDS) {
    const parsed = baseColumnTypes[id].parse(samples[id].value, column(id));
    if (!parsed.ok) throw new Error(parsed.message);
    cells[id] = { value: parsed.value };
  }
  const write = records.write({
    kind: 'create',
    containerId: 'table',
    expectedRevision: 0,
    positionKey: 'a',
    cells,
  });
  if (write.kind !== 'written') throw new Error(write.kind);
  const row = records.read(write.receipt.id);
  for (const id of BASE_COLUMN_TYPE_IDS) {
    const type = baseColumnTypes[id];
    const parsed = type.parse(row?.values[id], column(id));
    if (!parsed.ok) throw new Error(parsed.message);
    if (id === 'recurrence') {
      expect(parsed.value).toEqual({
        kind: 'schedule',
        schedule: { kind: 'monthly', day: 'last', time: '09:00' },
        nextAt,
      });
      expect(type.displayText(parsed.value, column(id))).toBe(
        `每月最后一天 09:00（下次 ${formatHistoryDateTime(nextAt, { locale: 'zh-CN' })}）`
      );
      expect(type.sortKey(parsed.value, column(id))).toBe(nextAt);
      continue;
    }
    expect(parsed.value).toEqual(samples[id].value);
    expect(type.displayText(parsed.value, column(id))).toBe(samples[id].text);
    expect(type.sortKey(parsed.value, column(id))).toBe(samples[id].key);
  }
  expect(baseColumnTypes.datetime.sortKey('2026-12-01T00:00:00.001Z', column('datetime'))).toBe(
    samples.datetime.key
  );
  expect(baseColumnTypes.status.storage).toBe(baseColumnTypes.select.storage);
  expect(
    baseColumnTypes.select.displayText('a', {
      columnId: 'field',
      options: [{ id: 'a', label: '已审核' }],
    })
  ).toBe('已审核');
});

it('reports malformed cell inputs before a write and recognises intentional clearing and non-repeating schedules', () => {
  const bad: Record<BaseColumnTypeId, JsonValue> = {
    text: 4,
    number: Infinity,
    date: '2026-02-29',
    datetime: '2026-04-31T01:00Z',
    checkbox: 'false',
    url: '/relative',
    select: '未登记',
    multi_select: ['a', 'a'],
    status: '已取消',
    relation: {
      kind: 'relation',
      targets: [
        { kind: 'record', id: 'x' },
        { kind: 'record', id: 'x' },
      ],
    },
    image: { kind: 'assets', assetIds: [], selectedAssetId: 'proof' },
    assignee: { kind: 'actor', actor: { kind: 'external', id: 'self-reported' } },
    recurrence: {
      kind: 'schedule',
      schedule: { kind: 'hourly', every_hours: 1, minute: 60 },
      nextAt: null,
    },
  };
  // 选项名是合法输入，校验前换成选项 ID；ID 优先，找不到的名称照样报错。
  expect(baseColumnTypes.status.parse('通过', column('status'))).toEqual({ ok: true, value: 'a' });
  expect(baseColumnTypes.multi_select.parse(['通过', 'z'], column('multi_select'))).toEqual({
    ok: true,
    value: ['a', 'z'],
  });
  expect(baseColumnTypes.select.parse('已取消', column('select'))).toEqual({
    ok: false,
    message: '此列需要一个现有选项的名称或 ID：「待审」、「通过」。',
  });
  for (const id of BASE_COLUMN_TYPE_IDS) {
    expect(baseColumnTypes[id].validate(bad[id], column(id)).ok).toBe(false);
    expect(baseColumnTypes[id].parse(null, column(id))).toEqual({ ok: true, value: null });
  }
  for (const [id, input] of [
    ['text', ''],
    ['multi_select', []],
    ['relation', { kind: 'relation', targets: [] }],
    ['image', { kind: 'assets', assetIds: [], selectedAssetId: null }],
  ] as const) {
    expect(baseColumnTypes[id].parse(input, column(id))).toEqual({ ok: true, value: null });
  }
  const oneOff = { kind: 'schedule', schedule: null, nextAt: 0 };
  expect(baseColumnTypes.recurrence.parse(oneOff, column('recurrence'))).toEqual({
    ok: true,
    value: oneOff,
  });
  expect(baseColumnTypes.recurrence.sortKey(oneOff, column('recurrence'))).toBe(0);
});

it('preserves field option identity and distinguishes unsupported, destructive and timezone-dependent conversions', () => {
  const changed = { ...column('status'), options: [{ id: 'other', label: '通过' }] };
  expect(convertBaseCell(column('select'), changed, 'a').kind).toBe('cleared');
  const fewerOptions = { ...column('multi_select'), options: [options[1]] };
  expect(convertBaseCell(column('multi_select'), fewerOptions, ['z', 'a'])).toMatchObject({
    kind: 'converted',
    value: ['a'],
    loss: expect.stringContaining('z'),
  });
  expect(convertBaseCell(column('multi_select'), column('status'), ['z', 'a']).kind).toBe(
    'cleared'
  );
  expect(convertBaseCell(column('status'), column('multi_select'), 'z')).toEqual({
    kind: 'converted',
    value: ['z'],
    loss: null,
  });
  expect(convertBaseCell(column('text'), column('status'), '待审')).toEqual({
    kind: 'converted',
    value: 'z',
    loss: null,
  });
  expect(convertBaseCell(column('text'), column('image'), 'cover').kind).toBe('unsupported');
  expect(convertBaseCell(column('image'), column('text'), samples.image.value)).toMatchObject({
    kind: 'converted',
    value: JSON.stringify(samples.image.value),
    loss: expect.any(String),
  });
  expect(convertBaseCell(column('status'), column('text'), 'removed').kind).toBe('invalid_source');
  expect(convertBaseCell(column('datetime'), column('date'), samples.datetime.value)).toMatchObject(
    { kind: 'converted', value: '2026-12-01', loss: expect.any(String) }
  );
  expect(convertBaseCell(column('date'), column('datetime'), '2026-06-03').kind).toBe(
    'timezone_required'
  );
  expect(
    convertBaseCell(column('date'), column('datetime'), '2026-06-03', () => '+08:00')
  ).toMatchObject({ kind: 'converted', value: '2026-06-03T00:00:00+08:00' });
});

it('applies exactly the previewed number or clearing to each quote and leaves the whole batch untouched on conflict', () => {
  const records = recordsForTest();
  const originals = [
    '42',
    '00123',
    '面议',
    '9007199254740993',
    '1.0000000000000001',
    '12,34',
    '1,234.50',
  ];
  const created = records.writeBatch(
    originals.map((value, i) => ({
      kind: 'create',
      containerId: 'table',
      expectedRevision: 0,
      positionKey: String(i),
      cells: { quote: { value } },
    }))
  );
  if (created.kind !== 'written') throw new Error(created.failure.kind);
  const preview = created.receipts.map(row =>
    convertBaseCell(column('text'), column('number'), records.read(row.id)?.values.quote)
  );
  expect(preview.map(item => item.kind)).toEqual([
    'converted',
    'converted',
    'cleared',
    'cleared',
    'cleared',
    'cleared',
    'converted',
  ]);
  expect(preview[0]).toEqual({ kind: 'converted', value: 42, loss: null });
  expect(preview[1]).toMatchObject({ kind: 'converted', value: 123, loss: expect.any(String) });
  const changes = created.receipts.map(({ id, revision }, i) => {
    const item = preview[i];
    if (item.kind !== 'converted' && item.kind !== 'cleared') throw new Error(item.message);
    return {
      kind: 'set',
      id,
      expectedRevision: revision,
      cells: { quote: { value: item.value } },
    } as const;
  });
  expect(records.writeBatch([changes[0], { ...changes[1], expectedRevision: 0 }])).toMatchObject({
    kind: 'rejected',
    changeIndex: 1,
    failure: { kind: 'revision_conflict' },
  });
  expect(records.read(changes[0].id)?.values.quote).toBe('42');
  expect(records.writeBatch(changes).kind).toBe('written');
  expect(changes.map(({ id }) => records.read(id)?.values.quote ?? null)).toEqual([
    42,
    123,
    null,
    null,
    null,
    null,
    1234.5,
  ]);
});

it('lets the record owner reject a relation to a trashed row without leaving the preceding row behind', () => {
  const records = recordsForTest();
  const blank = {
    kind: 'create',
    expectedRevision: 0,
    containerId: 'table',
    positionKey: 'a',
    cells: {},
  } as const;
  const target = records.write(blank);
  if (target.kind !== 'written') throw new Error(target.kind);
  const ref = { kind: 'record', id: target.receipt.id } as const;
  const relation = baseColumnTypes.relation.parse(
    { kind: 'relation', targets: [ref] },
    column('relation')
  );
  if (!relation.ok) throw new Error(relation.message);
  expect(
    records.write({ kind: 'trash', id: ref.id, expectedRevision: target.receipt.revision }).kind
  ).toBe('written');
  expect(
    records.writeBatch([blank, { ...blank, cells: { link: { value: relation.value } } }])
  ).toMatchObject({
    kind: 'rejected',
    changeIndex: 1,
    failure: { kind: 'target_unavailable', target: ref },
  });
  expect(records.count({ containerId: 'table' }).total).toBe(0);
});

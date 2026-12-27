import { formatHistoryDateTime } from '@app/schemas';
import type { JsonValue } from '@app/schemas';
import { createSemanticRecordTestRuntime } from '@linnya/plugin-host-contract/backend/semanticRecordTestRuntime';
import type { SemanticRecordCellWrite } from '@plugin/backend/semanticRecords';
import { expect, it, vi } from 'vitest';
import {
  BASE_COLUMN_TYPE_IDS,
  isSystemColumn,
  type BaseColumnTypeId,
} from '../../../../shared/definitions/columnTypes';
import { baseColumnTypes } from '..';

const options = [
  { id: 'z', label: '待审' },
  { id: 'a', label: '通过' },
];
const column = (type: BaseColumnTypeId) => ({
  columnId: 'field',
  type,
  options,
  agentName: (id: string) => (id === 'reviewer' ? '审稿助手' : null),
});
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
  file: {
    value: {
      kind: 'files',
      locators: ['file:///Users/me/%E5%90%88%E5%90%8C/Quote.PDF', 'file:///Users/me/notes'],
    },
    text: '/Users/me/合同/Quote.PDF\n/Users/me/notes',
    key: 'quote.pdf',
  },
  assignee: {
    value: { kind: 'actor', actor: { kind: 'agent', id: 'reviewer' } },
    text: '审稿助手',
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
  currency: { value: 1234.5, text: '1234.50 CNY', key: 1234.5 },
  percent: { value: 0.25, text: '25%', key: 0.25 },
  rating: { value: 4, text: '4/5', key: 4 },
  autonumber: { value: 12, text: '12', key: 12 },
  phone: { value: '+86 138 0000 0000', text: '+86 138 0000 0000', key: '+86 138 0000 0000' },
  email: { value: 'Ann@Example.org', text: 'Ann@Example.org', key: 'ann@example.org' },
  // 颜色列不排序，没有排序键。
  color: { value: '#1F6FEB, #F2C94C', text: '#1F6FEB, #F2C94C', key: null },
  created_time: {
    value: '2026-12-01T00:00:00.001Z',
    text: '2026-12-01T00:00:00.001Z',
    key: Date.UTC(2026, 11, 1, 0, 0, 0, 1),
  },
  modified_time: { value: '2026-12-01T00:00:00Z', text: '2026-12-01T00:00:00Z', key: Date.UTC(2026, 11, 1) },
  modified_by: {
    value: { kind: 'actor', actor: { kind: 'external' } },
    text: '外部 Agent',
    key: 'external',
  },
};
// 系统列只由系统写入，人和 Agent 的写入（含清空）一律拒绝，单独验证。
const WRITABLE_TYPE_IDS = BASE_COLUMN_TYPE_IDS.filter(id => !isSystemColumn(id));

it('round-trips all columns on a review record and projects names, order and instants from stored values', ({
  onTestFinished,
}) => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(new Date(2028, 1, 1, 12).getTime());
  onTestFinished(() => clock.mockRestore());
  const nextAt = new Date(2028, 1, 29, 9).getTime();
  const records = recordsForTest();
  const cells: Record<string, SemanticRecordCellWrite> = {};
  for (const id of WRITABLE_TYPE_IDS) {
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
  for (const id of WRITABLE_TYPE_IDS) {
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
    file: 'docs/报价单.pdf',
    assignee: { kind: 'actor', actor: { kind: 'external', id: 'self-reported' } },
    recurrence: {
      kind: 'schedule',
      schedule: { kind: 'hourly', every_hours: 1, minute: 60 },
      nextAt: null,
    },
    currency: '一千块',
    percent: '25‰',
    rating: 6,
    autonumber: 3,
    phone: 13800000000,
    email: 'ann@localhost',
    color: 'rgba(0, 0, 0, 0.5)',
    created_time: samples.created_time.value,
    modified_time: samples.modified_time.value,
    modified_by: samples.modified_by.value,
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
  for (const id of WRITABLE_TYPE_IDS) {
    expect(baseColumnTypes[id].validate(bad[id], column(id)).ok).toBe(false);
    expect(baseColumnTypes[id].parse(null, column(id))).toEqual({ ok: true, value: null });
  }
  for (const [id, input] of [
    ['text', ''],
    ['multi_select', []],
    ['relation', { kind: 'relation', targets: [] }],
    ['image', { kind: 'assets', assetIds: [], selectedAssetId: null }],
    ['file', { kind: 'files', locators: [] }],
  ] as const) {
    expect(baseColumnTypes[id].parse(input, column(id))).toEqual({ ok: true, value: null });
  }
  for (const id of BASE_COLUMN_TYPE_IDS.filter(isSystemColumn)) {
    const refused = { ok: false, message: expect.stringContaining('只读的系统列') };
    expect(baseColumnTypes[id].parse(bad[id], column(id))).toEqual(refused);
    expect(baseColumnTypes[id].parse(null, column(id))).toEqual(refused);
    // 只读不影响读取：行读回和导出照常有文字。
    expect(baseColumnTypes[id].displayText(samples[id].value, column(id))).toBe(samples[id].text);
  }
  const oneOff = { kind: 'schedule', schedule: null, nextAt: 0 };
  expect(baseColumnTypes.recurrence.parse(oneOff, column('recurrence'))).toEqual({
    ok: true,
    value: oneOff,
  });
  expect(baseColumnTypes.recurrence.sortKey(oneOff, column('recurrence'))).toBe(0);
});

it('accepts absolute paths for file columns, keeps the order once per file and refuses relative or home paths', () => {
  const file = column('file');
  expect(baseColumnTypes.file.parse('/Users/me/合同/报价单.pdf\n\n/Users/me/合同/报价单.pdf\nC:\\Work\\a.txt', file)).toEqual({
    ok: true,
    value: {
      kind: 'files',
      locators: [
        'file:///Users/me/%E5%90%88%E5%90%8C/%E6%8A%A5%E4%BB%B7%E5%8D%95.pdf',
        'file:///C:/Work/a.txt',
      ],
    },
  });
  expect(baseColumnTypes.file.parse(['/Volumes/example/片子.mov'], file)).toEqual({
    ok: true,
    value: { kind: 'files', locators: ['file:///Volumes/example/%E7%89%87%E5%AD%90.mov'] },
  });
  // Agent 照文件名写的 file: 地址，和路径写法得到同一个链接。
  expect(baseColumnTypes.file.parse('file:///Users/me/合同/报价单 #2.pdf', file)).toEqual(
    baseColumnTypes.file.parse('/Users/me/合同/报价单 #2.pdf', file)
  );
  // 存储形状里写路径也认；任何一项认不出就整格拒绝，不悄悄丢掉。
  expect(baseColumnTypes.file.parse({ kind: 'files', locators: ['/tmp/a', 'file:///tmp/b'] }, file)).toEqual({
    ok: true,
    value: { kind: 'files', locators: ['file:///tmp/a', 'file:///tmp/b'] },
  });
  for (const bad of ['~/Desktop/a.pdf', '合同/a.pdf', ['/tmp/a', './b'], { kind: 'files', locators: ['file:///tmp/a', 7] }]) {
    expect(baseColumnTypes.file.validate(bad, file).ok).toBe(false);
  }
  expect(baseColumnTypes.file.csvText({ kind: 'files', locators: ['file:///tmp/a', 'file:///tmp/b'] }, file)).toBe(
    '/tmp/a\n/tmp/b'
  );
  expect(baseColumnTypes.file.storedLabel({ kind: 'files', locators: ['file:///tmp/a', 'file:///tmp/b'] }, file)).toBe(
    'a、b'
  );
});

it('records the local user as one assignee whatever id the caller guesses, and accepts what it reads back', () => {
  const parse = (value: unknown) => baseColumnTypes.assignee.parse(value, column('assignee'));
  const user = { ok: true, value: { kind: 'actor', actor: { kind: 'user', id: 'local' } } };
  const external = { ok: true, value: { kind: 'actor', actor: { kind: 'external' } } };
  for (const input of [
    '用户',
    '本机用户',
    { kind: 'actor', actor: { kind: 'user' } },
    { kind: 'actor', actor: { kind: 'user', id: 'me' } },
  ])
    expect(parse(input)).toEqual(user);
  expect(parse('外部 Agent')).toEqual(external);
  for (const stored of [user.value, external.value])
    expect(parse(baseColumnTypes.assignee.displayText(stored, column('assignee')))).toEqual({ ok: true, value: stored });
  // “我”说不清是用户还是正在写入的 Agent，不替调用方猜，说明里给出能写什么。
  expect(parse('我')).toMatchObject({ ok: false, message: expect.stringContaining('“用户”') });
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

it('gives agents the same schedule wording as the grid and the scheduled-task page', () => {
  const text = (schedule: JsonValue) =>
    baseColumnTypes.recurrence.displayText({ kind: 'schedule', schedule, nextAt: null }, column('recurrence'));
  // 原来后端自己拼：每 1 小时的第 0 分钟、Cron 0 9 * * *、每月15日。
  expect(text({ kind: 'hourly', every_hours: 1, minute: 0 })).toBe('每小时');
  expect(text({ kind: 'hourly', every_hours: 2, minute: 30 })).toBe('每 2 小时，在第 30 分钟');
  expect(text({ kind: 'cron', expression: '0 9 * * *' })).toBe('每天 09:00');
  expect(text({ kind: 'monthly', day: 15, time: '09:00' })).toBe('每月 15 号 09:00');
  expect(text({ kind: 'weekly', weekdays: [1, 3], time: '09:00' })).toBe('每周一、三 09:00');
  expect(text(null)).toBe('不重复');
});

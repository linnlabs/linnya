import { ScheduledTaskScheduleSchema } from '@app/schemas/scheduled-tasks';
import { z } from 'zod';
import { defineColumnType } from './defineColumnType';

const id = z.string().regex(/\S/u);
const relation = z.strictObject({
  kind: z.literal('relation'),
  targets: z.array(z.strictObject({ kind: z.enum(['record', 'document']), id })),
});
const assets = z
  .strictObject({
    kind: z.literal('assets'),
    assetIds: z.array(id),
    selectedAssetId: id.nullable(),
  })
  .refine(
    ({ assetIds, selectedAssetId }) =>
      new Set(assetIds).size === assetIds.length &&
      (selectedAssetId === null || assetIds.includes(selectedAssetId))
  );
const actor = z.strictObject({
  kind: z.literal('actor'),
  actor: z.union([
    z.strictObject({ kind: z.enum(['user', 'agent']), id }),
    z.strictObject({ kind: z.literal('external') }),
  ]),
});
// 周期只承载可在格子里编辑的预设，复用时间表的钟点、星期和月末规则。
const preset = ScheduledTaskScheduleSchema.transform((schedule, ctx) => {
  if (
    schedule.kind === 'daily' ||
    schedule.kind === 'weekdays' ||
    schedule.kind === 'weekly' ||
    schedule.kind === 'monthly'
  )
    return schedule;
  ctx.addIssue({ code: 'custom', message: '周期列不支持此时间表' });
  return z.NEVER;
});
const recurrence = z
  .strictObject({
    kind: z.literal('schedule'),
    schedule: preset.nullable(),
    nextAt: z
      .int()
      .refine(ms => Number.isFinite(new Date(ms).getTime()))
      .nullable(),
  })
  .refine(
    ({ schedule }) =>
      schedule?.kind !== 'weekly' ||
      schedule.weekdays.every((day, index, days) => index === 0 || days[index - 1] < day)
  );

function recurrenceText({ schedule, nextAt }: z.infer<typeof recurrence>): string {
  let label: string;
  if (!schedule) label = '不重复';
  else {
    switch (schedule.kind) {
      case 'daily':
        label = `每天 ${schedule.time}`;
        break;
      case 'weekdays':
        label = `工作日 ${schedule.time}`;
        break;
      case 'weekly':
        label = `每周${schedule.weekdays.map(day => '一二三四五六日'[day - 1]).join('、')} ${schedule.time}`;
        break;
      case 'monthly':
        label = `每月${schedule.day === 'last' ? '最后一天' : `${schedule.day}日`} ${schedule.time}`;
        break;
    }
  }
  return nextAt === null ? label : `${label}（下次 ${new Date(nextAt).toISOString()}）`;
}

export const structuredColumns = {
  relation: defineColumnType('relation', {
    storage: 'object_refs',
    schema: relation,
    expected: '按种类和 ID 唯一的对象引用列表',
    targets: ['text'],
    accepts: ({ targets }) =>
      new Set(targets.map(t => JSON.stringify([t.kind, t.id]))).size === targets.length,
    empty: value => !value.targets.length,
    text: ({ targets }) =>
      targets.map(t => `${t.kind === 'record' ? '记录' : '文档'} ${t.id}`).join('、'),
    sort: null,
  }),
  image: defineColumnType('image', {
    storage: 'asset_refs',
    schema: assets,
    expected: '不重复的资产 ID 列表，选定图片须在列表中',
    targets: ['text'],
    empty: value => !value.assetIds.length,
    text: value =>
      value.assetIds.map(id => (id === value.selectedAssetId ? `${id}（选定）` : id)).join('、'),
    sort: null,
  }),
  assignee: defineColumnType('assignee', {
    storage: 'actor',
    schema: actor,
    expected: '用户、Agent 或外部执行者',
    targets: ['text'],
    text: ({ actor }) =>
      actor.kind === 'external'
        ? '外部 Agent'
        : `${actor.kind === 'user' ? '用户' : 'Agent'} ${actor.id}`,
    sort: ({ actor }) => (actor.kind === 'external' ? 'external' : `${actor.kind}:${actor.id}`),
  }),
  recurrence: defineColumnType('recurrence', {
    storage: 'schedule',
    schema: recurrence,
    expected: '不重复、每天、工作日、每周或每月的周期及下次时刻',
    targets: ['text'],
    text: recurrenceText,
    sort: value => value.nextAt,
  }),
};

import { HostFileLocatorSchema, formatHistoryDateTime } from '@app/schemas';
import { ScheduledTaskScheduleSchema } from '@app/schemas/scheduled-tasks';
import { z } from 'zod';
import {
  fileLinkName,
  fileLinkPath,
  parseFileLinkPath,
} from '../../../../shared/features/fileLinks/fileLinkPaths';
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
const files = z
  .strictObject({ kind: z.literal('files'), locators: z.array(HostFileLocatorSchema) })
  .refine(({ locators }) => new Set(locators).size === locators.length);

/**
 * 命令和 CSV 可以直接写本机绝对路径：一个路径、一行一个的文字或路径列表，也认存储形状里写路径。
 * 能认的换成规范地址并去重；有一项认不出就原样交给 schema 报错，不悄悄丢掉一部分。
 * 写入时不查文件在不在：未经用户确认的路径由界面显示“等你确认”，确认后才由 Host 检查。
 */
function fileLinksInput(raw: unknown): unknown {
  const entries =
    typeof raw === 'string'
      ? raw.split(/\r?\n/u).filter(line => line.trim())
      : Array.isArray(raw)
        ? raw
        : raw && typeof raw === 'object' && 'kind' in raw && raw.kind === 'files' && 'locators' in raw && Array.isArray(raw.locators)
          ? raw.locators
          : null;
  if (!entries || !entries.every(entry => typeof entry === 'string')) return raw;
  const locators: string[] = [];
  for (const entry of entries) {
    const parsed = parseFileLinkPath(entry);
    if (!parsed.ok) return raw;
    locators.push(parsed.locator);
  }
  return { kind: 'files', locators: [...new Set(locators)] };
}

const actor = z.strictObject({
  kind: z.literal('actor'),
  actor: z.union([
    z.strictObject({ kind: z.enum(['user', 'agent']), id }),
    z.strictObject({ kind: z.literal('external') }),
  ]),
});
// 同一共享字段也会被其他入口填写，读取必须能展示宿主保存的全部合法时间表。
const recurrence = z
  .strictObject({
    kind: z.literal('schedule'),
    schedule: ScheduledTaskScheduleSchema.nullable(),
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
      case 'once':
        label = `${schedule.date} ${schedule.time}`;
        break;
      case 'hourly':
        label = `每 ${schedule.every_hours} 小时的第 ${schedule.minute} 分钟`;
        break;
      case 'cron':
        label = `Cron ${schedule.expression}`;
        break;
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
  return nextAt === null
    ? label
    : `${label}（下次 ${formatHistoryDateTime(nextAt, { locale: 'zh-CN' })}）`;
}

export const structuredColumns = {
  relation: defineColumnType('relation', {
    schema: relation,
    expected: '各不重复的关联记录或文档',

    accepts: ({ targets }) =>
      new Set(targets.map(t => JSON.stringify([t.kind, t.id]))).size === targets.length,
    empty: value => !value.targets.length,
    text: ({ targets }) =>
      targets.map(t => `${t.kind === 'record' ? '记录' : '文档'} ${t.id}`).join('、'),
    sort: null,
  }),
  image: defineColumnType('image', {
    schema: assets,
    expected: '各不重复的图片，封面须从这些图片中选择',

    empty: value => !value.assetIds.length,
    text: value =>
      value.assetIds.map(id => (id === value.selectedAssetId ? `${id}（选定）` : id)).join('、'),
    sort: null,
  }),
  file: defineColumnType('file', {
    schema: files,
    expected: '本机文件或文件夹的绝对路径，一行一个，例如「/Users/me/合同/报价单.pdf」；不收相对路径和 ~ 开头的路径',
    input: fileLinksInput,
    empty: value => !value.locators.length,
    // 给 Agent 和 CSV 写完整路径，一行一个；给人看的一行文字只写文件名。
    text: value => value.locators.map(fileLinkPath).join('\n'),
    label: value => value.locators.map(fileLinkName).join('、'),
    csv: value => value.locators.map(fileLinkPath).join('\n'),
    // 与记录端口一致：按第一个文件的文件名折叠后排序。
    sort: value => (value.locators[0] ? fileLinkName(value.locators[0]).normalize('NFKC').toLowerCase() : null),
  }),
  assignee: defineColumnType('assignee', {
    schema: actor,
    expected: '用户、Agent 或外部执行者',

    text: ({ actor }) =>
      actor.kind === 'external'
        ? '外部 Agent'
        : actor.kind === 'user' && actor.id === 'local'
          ? '本机用户'
          : `${actor.kind === 'user' ? '用户' : 'Agent'} ${actor.id}`,
    // 负责人列不能在视图里排序（见列查询能力表）；这条规则只给行读回的 presentation.sortKey，
    // 让命令行读者能把同一执行者的行排在一起。
    sort: ({ actor }) => (actor.kind === 'external' ? 'external' : `${actor.kind}:${actor.id}`),
  }),
  recurrence: defineColumnType('recurrence', {
    schema: recurrence,
    expected: '有效的时间表及下次时刻',

    text: recurrenceText,
    sort: value => value.nextAt,
  }),
};

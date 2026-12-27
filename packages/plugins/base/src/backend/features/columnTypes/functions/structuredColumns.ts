import { HostFileLocatorSchema, formatHistoryDateTime } from '@app/schemas';
import { ScheduledTaskScheduleSchema, describeSchedule } from '@app/schemas/scheduled-tasks';
import { z } from 'zod';
import {
  fileLinkName,
  fileLinkPath,
  parseFileLinkPath,
} from '../../../../shared/features/fileLinks/fileLinkPaths';
import { LOCAL_USER_ACTOR } from '../../../../shared/definitions/columnTypes';
import { defineColumnType, type ColumnRule } from './defineColumnType';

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
    z.strictObject({ kind: z.enum(['external', 'automation', 'plugin']) }),
  ]),
});
const LOCAL_USER_TEXT = '本机用户';
const EXTERNAL_TEXT = '外部 Agent';

/**
 * 用户和外部 Agent 可以直接写名称，读回时显示什么就能写什么；具名 Agent 会改名、重名，仍要写编号。用户的编号由这里定，不采用调用方写的：
 * 命令行和 Agent 无从得知编号，各写各的会让同一个人变成几个执行者，按负责人筛选时漏行。
 */
function actorInput(raw: unknown): unknown {
  if (raw === '用户' || raw === LOCAL_USER_TEXT) return { kind: 'actor', actor: LOCAL_USER_ACTOR };
  if (raw === EXTERNAL_TEXT) return { kind: 'actor', actor: { kind: 'external' } };
  const wrapped = z.object({ kind: z.literal('actor'), actor: z.object({ kind: z.literal('user') }) }).safeParse(raw);
  return wrapped.success ? { kind: 'actor', actor: LOCAL_USER_ACTOR } : raw;
}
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

/**
 * 给 Agent、命令行的周期文字。规则调用定时任务页面和格子共用的 describeSchedule，三处同一说法；
 * 下次时刻写完整日期时间而不写“明天 09:00”这类相对说法，Agent 拿到的文字过一天也不会变错。
 */
function recurrenceText({ schedule, nextAt }: z.infer<typeof recurrence>): string {
  const label = schedule ? describeSchedule(schedule, { locale: 'zh-CN' }) : '不重复';
  return nextAt === null
    ? label
    : `${label}（下次 ${formatHistoryDateTime(nextAt, { locale: 'zh-CN' })}）`;
}

/** 执行者的读法，人员列和修改人共用。 */
export const actorRule: ColumnRule<z.infer<typeof actor>> = {
  schema: actor,
  expected: '用户、Agent、外部 Agent、插件或自动化',

  // 已从项目里移除的 Agent 查不到名字，写“未知 Agent”；内部 ID 不是名字，要按 ID 找的读原值。
  text: ({ actor }, column) => {
    if (!('id' in actor)) {
      return { automation: '自动化', plugin: '插件', external: EXTERNAL_TEXT }[actor.kind];
    }
    if (actor.kind === 'agent') return column.agentName?.(actor.id) ?? '未知 Agent';
    return actor.id === LOCAL_USER_ACTOR.id ? LOCAL_USER_TEXT : `用户 ${actor.id}`;
  },
  // 负责人列不能在视图里排序（见列查询能力表）；这条规则只给行读回的 presentation.sortKey，
  // 让命令行读者能把同一执行者的行排在一起。
  sort: ({ actor }) => (!('id' in actor) ? actor.kind : `${actor.kind}:${actor.id}`),
};

export const structuredColumns = {
  relation: defineColumnType('relation', {
    schema: relation,
    expected: '各不重复的关联记录或文档，例如 {"kind":"relation","targets":[{"kind":"record","id":"行ID"}]}，关联文档时目标用 {"kind":"document","id":"文档ID"}',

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
    expected: '此电脑上文件或文件夹的绝对路径，每行一个，例如“/Users/me/合同/报价单.pdf”。不支持相对路径或以 ~ 开头的路径',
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
    ...actorRule,
    expected:
      '“用户”、“外部 Agent”，或已登记的 Agent，例如 {"kind":"actor","actor":{"kind":"agent","id":"default"}}',
    input: actorInput,
  }),
  recurrence: defineColumnType('recurrence', {
    schema: recurrence,
    expected: '有效的时间表及下次时刻',

    text: recurrenceText,
    sort: value => value.nextAt,
  }),
};

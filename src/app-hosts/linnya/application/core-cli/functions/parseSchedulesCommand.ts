import { parseArgs } from 'node:util';
import type { ScheduledCommand } from '@app/schemas/scheduled-tasks';

export const SCHEDULES_COMMANDS = ['list', 'show', 'runs', 'folder', 'create', 'update', 'pause', 'resume', 'run-now'] as const;
export type SchedulesCommand = (typeof SCHEDULES_COMMANDS)[number];

const RUNS_LIMIT = { default: 5, max: 100 };

export interface ParsedSchedulesCommand {
  /** list、folder、create 不带任务 ID，此时不读取。 */
  readonly taskId: string;
  readonly expectedRevision: number | undefined;
  readonly runsLimit: number;
  /** 时间是用哪个选项写的，校验失败时按它说明。 */
  readonly timeOption: 'once' | 'cron' | 'schedule';
  readonly fields: Readonly<Record<string, unknown>>;
  /** 本地命令里写出来的部分；完整命令由 `applyCommandPatch` 补齐。 */
  readonly command: Partial<ScheduledCommand> | undefined;
}

export function isSchedulesCommand(value: string | undefined): value is SchedulesCommand {
  return SCHEDULES_COMMANDS.some(command => command === value);
}

/**
 * 一次性时间不含引号也能原样到达 CLI：Windows 受管 PowerShell 会去掉原生命令参数里的双引号，
 * JSON 写法在那里第一次必失败。日期和时间的取值范围仍由时间表 schema 校验。
 */
function parseOnce(value: string) {
  const match = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})$/u.exec(value.trim());
  if (!match) throw new Error('--once expects local date and time as YYYY-MM-DDTHH:MM, for example 2027-01-01T09:00.');
  return { kind: 'once', date: match[1], time: match[2] };
}

function parseScheduleJson(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    throw new Error('--schedule must be JSON. If the shell removed its double quotes, use --once or --cron instead.');
  }
}

function parseLimit(value: string | undefined): number {
  const limit = Number(value ?? RUNS_LIMIT.default);
  if (!Number.isInteger(limit) || limit < 1 || limit > RUNS_LIMIT.max) {
    throw new Error(`--limit must be a whole number from 1 to ${RUNS_LIMIT.max}.`);
  }
  return limit;
}

/** 空字符串会被 Number 读成 0，正好是新任务的版本号，核对就失去意义。 */
function parseRevision(value: string): number {
  if (!/^\d+$/u.test(value)) throw new Error('--revision must be the number that linnya schedules show prints as revision.');
  return Number(value);
}

/** 没写的选项不能留成 undefined 键：校验会原样保留它，更新时就把任务原来的内容盖掉了。 */
function given(fields: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));
}

/** 只解析参数形状；任务字段的合法性交给创建/更新请求 schema。 */
export function parseSchedulesCommand(command: SchedulesCommand, args: string[]): ParsedSchedulesCommand {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
    name: { type: 'string' }, prompt: { type: 'string' }, schedule: { type: 'string' }, cron: { type: 'string' },
    once: { type: 'string' }, agent: { type: 'string' }, model: { type: 'string' }, 'missed-policy': { type: 'string' },
    'watch-folder': { type: 'string' }, program: { type: 'string' }, entry: { type: 'string' }, cwd: { type: 'string' },
    arg: { type: 'string', multiple: true }, 'timeout-seconds': { type: 'string' },
    permission: { type: 'string' }, revision: { type: 'string' }, limit: { type: 'string' },
  } });
  const changes = command === 'create' || command === 'update';
  const unexpected = Object.keys(values).find(option =>
    option === 'limit' ? command !== 'runs' : option === 'revision' ? command !== 'update' : !changes);
  if (unexpected) throw new Error(`--${unexpected} is not an option of ${command}.`);
  const expectsTask = command !== 'list' && command !== 'folder' && command !== 'create';
  if (positionals.length !== Number(expectsTask)) {
    throw new Error(expectsTask ? `Name one task: linnya schedules ${command} <id>.` : `Unexpected argument "${positionals[0]}".`);
  }

  const timing = [values.once, values.cron, values.schedule].filter(value => value !== undefined);
  if (timing.length > 1) throw new Error('Use only one of --once, --cron or --schedule.');
  const local = given({ program: values.program, entry: values.entry, cwd: values.cwd, args: values.arg,
    timeout_seconds: values['timeout-seconds'] === undefined ? undefined : Number(values['timeout-seconds']) });
  const runsLocally = Object.keys(local).length > 0;
  if (runsLocally && [values.prompt, values.agent, values.model].some(value => value !== undefined)) {
    throw new Error('A script or program does not take --prompt, --agent or --model.');
  }
  if (command === 'create') {
    const missing = [
      ...(values.name === undefined ? ['--name'] : []),
      ...(timing.length === 0 ? ['a time (--once, --cron or --schedule)'] : []),
      ...(values.entry === undefined && values.program === undefined && values.prompt === undefined
        ? ['what to run (--entry, --program or --prompt)'] : []),
    ];
    if (missing.length > 0) throw new Error(`create still needs ${missing.join(', ')}.`);
  }
  const watch = values['watch-folder'];
  if (watch !== undefined && watch !== 'on' && watch !== 'off') throw new Error('--watch-folder expects on or off.');
  const fields = given({
    watch_folder: watch === undefined ? undefined : watch === 'on',
    name: values.name, prompt: values.prompt, agent: values.agent,
    schedule: values.once !== undefined ? parseOnce(values.once)
      : values.schedule !== undefined ? parseScheduleJson(values.schedule)
        : values.cron === undefined ? undefined : { kind: 'cron', expression: values.cron },
    model_config_id: values.model === 'default' ? null : values.model,
    missed_policy: values['missed-policy'], permission_level: values.permission,
  });
  if (command === 'update' && !runsLocally && Object.keys(fields).length === 0) throw new Error('Name at least one thing to change.');
  return {
    taskId: positionals[0],
    expectedRevision: values.revision === undefined ? undefined : parseRevision(values.revision),
    runsLimit: parseLimit(values.limit),
    timeOption: values.once !== undefined ? 'once' : values.cron !== undefined ? 'cron' : 'schedule',
    fields,
    command: runsLocally ? local : undefined,
  };
}

/**
 * 新建或换了程序时，没写的部分用默认值；否则只改写出来的部分。
 * 换程序不沿用旧参数，它们是给原来那个程序的。
 */
export function applyCommandPatch(current: ScheduledCommand | undefined, patch: Partial<ScheduledCommand>): ScheduledCommand {
  return current && patch.program === undefined
    ? { ...current, ...patch }
    : { program: 'node', cwd: '.', args: [], timeout_seconds: 60, ...patch };
}

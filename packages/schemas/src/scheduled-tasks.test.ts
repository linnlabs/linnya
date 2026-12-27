import { describe, expect, it } from 'vitest';
import {
  describeSchedule,
  describeScheduledCommandResult,
  presetFromCron,
  ScheduledCommandResultSchema,
  ScheduledTaskCreateRequestSchema,
  ScheduledTaskNotificationSchema,
  ScheduledTaskPreviewScheduleRequestSchema,
  ScheduledTaskRunTriggerSchema,
  ScheduledTaskScheduleSchema,
  ScheduledTaskSchema,
  ScheduledTaskUpdateRequestSchema,
  ScheduledTaskWatchStatusSchema,
} from './scheduled-tasks';

describe('scheduled task contract', () => {
  it('接受界面的七种时间表', () => {
    const schedules = [
      { kind: 'once', date: '2026-11-30', time: '09:00' },
      { kind: 'hourly', every_hours: 6, minute: 15 },
      { kind: 'daily', time: '22:00' },
      { kind: 'weekdays', time: '09:00' },
      { kind: 'weekly', weekdays: [1, 5], time: '10:00' },
      { kind: 'monthly', day: 'last', time: '18:30' },
      { kind: 'cron', expression: '0 9 * * 1-5' },
    ];
    for (const schedule of schedules) expect(ScheduledTaskScheduleSchema.parse(schedule)).toEqual(schedule);
  });

  it('拒绝不在界面选项里的写法', () => {
    expect(ScheduledTaskScheduleSchema.safeParse({ kind: 'daily', time: '9:00' }).success).toBe(false);
    expect(ScheduledTaskScheduleSchema.safeParse({ kind: 'hourly', every_hours: 5, minute: 0 }).success).toBe(false);
    expect(ScheduledTaskScheduleSchema.safeParse({ kind: 'monthly', day: 31, time: '09:00' }).success).toBe(false);
    expect(ScheduledTaskScheduleSchema.safeParse({ kind: 'weekly', weekdays: [0], time: '09:00' }).success).toBe(false);
  });

  it('预览可以另要一个月的运行日期，范围不能倒着也不能过长', () => {
    const schedule = { kind: 'daily', time: '09:00' };
    const request = (from: string, to: string) => ScheduledTaskPreviewScheduleRequestSchema.safeParse({ schedule, run_days_in: { from, to } }).success;
    expect(ScheduledTaskPreviewScheduleRequestSchema.parse({ schedule })).toEqual({ schedule });
    expect(request('2026-11-01', '2026-11-30')).toBe(true);
    expect(request('2026-11-30', '2026-11-30')).toBe(true);
    expect(request('2026-11-30', '2026-11-01')).toBe(false);
    expect(request('2026-01-01', '2026-12-31')).toBe(false);
    expect(request('2026-13-01', '2026-13-02')).toBe(false);
  });

  it('新建要给全字段，修改只给要改的', () => {
    const create = {
      project_id: 'p1',
      name: '每日行业新闻',
      prompt: '汇总过去 24 小时的新闻',
      agent: 'default',
      model_config_id: null,
      schedule: { kind: 'weekdays', time: '09:00' },
      missed_policy: 'run_latest',
      permission_level: 'standard',
    };
    expect(ScheduledTaskCreateRequestSchema.parse(create)).toEqual(create);
    expect(ScheduledTaskCreateRequestSchema.safeParse({ ...create, name: '  ' }).success).toBe(false);
    expect(ScheduledTaskUpdateRequestSchema.parse({ task_id: 't1', expected_revision: 3, permission_level: 'read_only' }))
      .toEqual({ task_id: 't1', expected_revision: 3, permission_level: 'read_only' });
  });

  it('支持命令任务目录监听配置、状态与 folder_change 触发源，并拒绝给 Agent 任务开启', () => {
    const commandCreate = {
      project_id: 'p1',
      name: '目录同步',
      command: { program: 'node', entry: '../scripts/sync.mjs', cwd: '/proj/inbox', args: [], timeout_seconds: 60 },
      schedule: { kind: 'cron', expression: '*/5 * * * *' },
      missed_policy: 'run_latest',
      permission_level: 'standard',
      watch_folder: true,
    };
    expect(ScheduledTaskCreateRequestSchema.parse(commandCreate)).toEqual(commandCreate);
    expect(ScheduledTaskUpdateRequestSchema.parse({ task_id: 't1', expected_revision: 1, watch_folder: false }))
      .toEqual({ task_id: 't1', expected_revision: 1, watch_folder: false });
    expect(ScheduledTaskRunTriggerSchema.parse('folder_change')).toBe('folder_change');
    for (const status of ['off', 'watching', 'pending', 'unavailable', 'inactive'] as const) {
      expect(ScheduledTaskWatchStatusSchema.parse(status)).toBe(status);
    }
    const baseTask = {
      id: 't1',
      project_id: 'p1',
      name: '目录同步',
      prompt: '',
      command: commandCreate.command,
      agent: 'default',
      model_config_id: null,
      model_unavailable: false,
      agent_unavailable: false,
      schedule: commandCreate.schedule,
      missed_policy: 'run_latest',
      permission_level: 'standard',
      enabled: true,
      state: 'scheduled',
      next_run_at: 1_000,
      last_run: null,
      consecutive_failures: 0,
      unread_count: 0,
      run_count: 0,
      storage_bytes: null,
      source: { kind: 'user' },
      created_at: 1,
      updated_at: 1,
      revision: 0,
      watch_folder: true,
      watch_status: 'unavailable',
      watch_reason: 'directory_unavailable',
    };
    expect(ScheduledTaskSchema.parse(baseTask)).toEqual(baseTask);
    expect(ScheduledTaskSchema.safeParse({
      ...baseTask,
      command: undefined,
      prompt: 'Agent prompt',
      watch_folder: true,
    }).success).toBe(false);
  });
});

describe('本地命令的进程结果', () => {
  it('每种结果都有中英文说法，中文带数字和信号名', () => {
    const results = [
      [{ kind: 'exited', exit_code: 0 }, '进程已正常退出（退出码 0）', 'Process exited cleanly (code 0)'],
      [{ kind: 'exited', exit_code: 3, stderr: '缺少热度' }, '进程退出码 3', 'Process exited with code 3'],
      [{ kind: 'killed_by_signal', signal: 'SIGSEGV' }, '进程异常终止（SIGSEGV）', 'Process ended abnormally (SIGSEGV)'],
      [{ kind: 'directory_unavailable' }, '工作目录不可用', 'Working directory unavailable'],
      [{ kind: 'program_unavailable' }, '程序不可用', 'Program unavailable'],
      [{ kind: 'entry_unavailable' }, '入口脚本不可用', 'Entry script unavailable'],
      [{ kind: 'permission_denied' }, '权限被拒绝', 'Permission denied'],
      [{ kind: 'approval_rejected' }, '你已拒绝此次运行', 'You rejected this run'],
      [{ kind: 'timed_out' }, '执行超时', 'Timed out'],
      [{ kind: 'output_limit_exceeded' }, '输出超出上限', 'Output limit exceeded'],
      [{ kind: 'launch_failed' }, '启动失败', 'Failed to start'],
      [{ kind: 'interrupted' }, '进程已中断', 'Process interrupted'],
    ] as const;
    for (const [value, zh, en] of results) {
      const result = ScheduledCommandResultSchema.parse(value);
      expect(describeScheduledCommandResult(result, 'zh-CN')).toBe(zh);
      expect(describeScheduledCommandResult(result, 'en-US')).toBe(en);
    }
  });

  it('失败通知可以带上进程结果，Agent 任务的失败通知不带', () => {
    const failed = { kind: 'failed', task_id: 't1', task_name: '库存', conversation_id: null, reason: 'run_failed' };
    expect(ScheduledTaskNotificationSchema.parse({ ...failed, command_result: { kind: 'timed_out' } }))
      .toEqual({ ...failed, command_result: { kind: 'timed_out' } });
    expect(ScheduledTaskNotificationSchema.parse({ ...failed, conversation_id: 'c1' })).toEqual({ ...failed, conversation_id: 'c1' });
  });
});

describe('与预设等价的 cron', () => {
  it('认出 Host 会为各预设生成的写法', () => {
    expect(presetFromCron('0 9 * * *')).toEqual({ kind: 'daily', time: '09:00' });
    expect(presetFromCron('30 8 * * 1-5')).toEqual({ kind: 'weekdays', time: '08:30' });
    expect(presetFromCron('0 10 * * 1,5')).toEqual({ kind: 'weekly', weekdays: [1, 5], time: '10:00' });
    expect(presetFromCron('0 10 * * 0')).toEqual({ kind: 'weekly', weekdays: [7], time: '10:00' });
    expect(presetFromCron('30 18 L * *')).toEqual({ kind: 'monthly', day: 'last', time: '18:30' });
    expect(presetFromCron('0 9 15 * *')).toEqual({ kind: 'monthly', day: 15, time: '09:00' });
    expect(presetFromCron('15 */6 * * *')).toEqual({ kind: 'hourly', every_hours: 6, minute: 15 });
    expect(presetFromCron('0 * * * *')).toEqual({ kind: 'hourly', every_hours: 1, minute: 0 });
  });

  it('同一时间的其他常见写法也归到同一预设', () => {
    expect(presetFromCron('  00  09 * * 7 ')).toEqual({ kind: 'weekly', weekdays: [7], time: '09:00' });
    expect(presetFromCron('0 9 * * 1,2,3,4,5')).toEqual({ kind: 'weekdays', time: '09:00' });
    expect(presetFromCron('0 9 * * 0-6')).toEqual({ kind: 'daily', time: '09:00' });
    expect(presetFromCron('0 9 * * 5,1,1')).toEqual({ kind: 'weekly', weekdays: [1, 5], time: '09:00' });
  });

  it('预设表达不了的保持自定义', () => {
    for (const expression of [
      '0 9 31 * *', '0 9 0 * *', '0 9 1,15 * *', '*/30 * * * *', '0 */5 * * *', '0 9 * 1 *', '0 9 1 * 1',
      '0 9 * * MON', '0 9-17 * * *', '0 9 * *', '0 24 * * *', '60 9 * * *', '0 9 * * 1-3-5', '0 9 * * 5-1',
    ]) {
      expect(presetFromCron(expression), expression).toBeNull();
    }
  });
});

describe('时间表的一句话说法', () => {
  // 2026-11-23 周一 10:00（本地时间）
  const zh = { locale: 'zh-CN', now: new Date(2026, 10, 23, 10, 0) };
  const en = { locale: 'en-US', now: zh.now };

  it('七种方式各一句', () => {
    expect(describeSchedule({ kind: 'weekdays', time: '09:00' }, zh)).toBe('工作日 09:00');
    expect(describeSchedule({ kind: 'weekly', weekdays: [5, 1], time: '10:00' }, zh)).toBe('每周一、五 10:00');
    expect(describeSchedule({ kind: 'hourly', every_hours: 1, minute: 15 }, zh)).toBe('每小时第 15 分钟');
    expect(describeSchedule({ kind: 'hourly', every_hours: 1, minute: 0 }, zh)).toBe('每小时');
    expect(describeSchedule({ kind: 'hourly', every_hours: 6, minute: 0 }, zh)).toBe('每 6 小时');
    expect(describeSchedule({ kind: 'hourly', every_hours: 6, minute: 15 }, zh)).toBe('每 6 小时，在第 15 分钟');
    expect(describeSchedule({ kind: 'monthly', day: 'last', time: '18:30' }, zh)).toBe('每月最后一天 18:30');
    expect(describeSchedule({ kind: 'monthly', day: 10, time: '08:00' }, zh)).toBe('每月 10 号 08:00');
    expect(describeSchedule({ kind: 'daily', time: '22:00' }, zh)).toBe('每天 22:00');
    expect(describeSchedule({ kind: 'once', date: '2026-11-30', time: '09:00' }, zh)).toBe('11月30日 09:00，仅一次');
    expect(describeSchedule({ kind: 'once', date: '2027-01-03', time: '09:00' }, zh)).toBe('2027年1月3日 09:00，仅一次');
    expect(describeSchedule({ kind: 'cron', expression: '0 9 1,15 * *' }, zh)).toBe('自定义：0 9 1,15 * *');
  });

  it('与预设等价的 cron 按预设说', () => {
    expect(describeSchedule({ kind: 'cron', expression: '0 9 * * 1-5' }, zh)).toBe('工作日 09:00');
    expect(describeSchedule({ kind: 'cron', expression: '0 10 * * 1,5' }, zh)).toBe('每周一、五 10:00');
  });

  it('每 N 分钟的 cron 说成频率；间隔其实不均匀的照原样写', () => {
    expect(describeSchedule({ kind: 'cron', expression: '*/30 * * * *' }, zh)).toBe('每 30 分钟');
    expect(describeSchedule({ kind: 'cron', expression: ' */5  * * * * ' }, en)).toBe('Every 5 minutes');
    for (const expression of ['*/45 * * * *', '*/7 * * * *', '*/30 9-18 * * *', '*/0 * * * *']) {
      expect(describeSchedule({ kind: 'cron', expression }, zh)).toBe(`自定义：${expression}`);
    }
  });

  it('英文界面写英文', () => {
    expect(describeSchedule({ kind: 'weekly', weekdays: [5, 1], time: '10:00' }, en)).toBe('Every Mon, Fri at 10:00');
    expect(describeSchedule({ kind: 'hourly', every_hours: 6, minute: 15 }, en)).toBe('Every 6 hours at minute 15');
    expect(describeSchedule({ kind: 'monthly', day: 'last', time: '18:30' }, en)).toBe('Monthly on the last day at 18:30');
    expect(describeSchedule({ kind: 'once', date: '2026-11-30', time: '09:00' }, en)).toBe('Nov 30 at 09:00, once');
    expect(describeSchedule({ kind: 'cron', expression: '0 9 1,15 * *' }, en)).toBe('Custom: 0 9 1,15 * *');
  });
});

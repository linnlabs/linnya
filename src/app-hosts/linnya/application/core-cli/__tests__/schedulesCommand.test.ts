import Database from 'better-sqlite3';
import { afterAll, describe, expect, it } from 'vitest';
import { ScheduledTaskCreateRequestSchema } from '@app/schemas/scheduled-tasks';
import { parseSchedulesCommand } from '../functions/parseSchedulesCommand';
import { prepareSchedulesCli, SCHEDULES_USAGE } from '../orchestration/prepareSchedulesCli';

// 参数错误在执行前返回，不触达数据库。
const db = new Database(':memory:');
afterAll(() => db.close());

describe('linnya schedules arguments', () => {
  it('keeps command arguments separate and requires a complete replacement on update', () => {
    const { fields } = parseSchedulesCommand('create', ['--name', '库存', '--program', 'node', '--cwd', '/库存 同步',
      '--entry', '同步.mjs', '--arg=--region', '--arg=华 东', '--cron', '*/5 * * * *']);
    expect(ScheduledTaskCreateRequestSchema.parse({ ...fields, project_id: 'p', missed_policy: 'skip', permission_level: 'standard' }))
      .toMatchObject({ command: { cwd: '/库存 同步', entry: '同步.mjs', args: ['--region', '华 东'], timeout_seconds: 60 } });
    expect(() => parseSchedulesCommand('update', ['id', '--arg=a'])).toThrow(/--program/u);
    expect(() => parseSchedulesCommand('create', ['--program', 'node', '--cwd', '/', '--prompt', 'mix'])).toThrow(/--prompt/u);
  });

  it('accepts a one-time schedule without any quotes', () => {
    const parsed = parseSchedulesCommand('create', ['--name', 'Reminder', '--prompt', 'Check the draft', '--once', '2027-01-01T09:00']);
    expect(parsed.fields.schedule).toEqual({ kind: 'once', date: '2027-01-01', time: '09:00' });
    expect(ScheduledTaskCreateRequestSchema.safeParse({ ...parsed.fields, project_id: 'project-1', agent: 'default',
      model_config_id: null, missed_policy: 'run_latest', permission_level: 'standard' }).success).toBe(true);
    expect(parseSchedulesCommand('create', ['--once', '2027-01-01 09:00']).fields.schedule)
      .toEqual({ kind: 'once', date: '2027-01-01', time: '09:00' });
  });

  it('rejects malformed one-time values and more than one timing option', () => {
    expect(() => parseSchedulesCommand('create', ['--once', 'tomorrow 9am'])).toThrow(/YYYY-MM-DDTHH:MM/u);
    expect(() => parseSchedulesCommand('create', ['--once', '2027-01-01T09:00', '--cron', '0 9 * * *'])).toThrow(/only one/u);
    expect(() => parseSchedulesCommand('update', ['task-1', '--schedule', '{}', '--cron', '0 9 * * *'])).toThrow(/only one/u);
  });

  it('points JSON that lost its quotes in the shell back to --once or --cron', () => {
    const stripped = '{kind:once,date:2027-01-01,time:09:00}';
    const prepared = prepareSchedulesCli(db, ['create', '--name', 'Reminder', '--prompt', 'Check', '--schedule', stripped]);
    expect(prepared).toMatchObject({ status: 'completed', result: { exitCode: 2, stderr: expect.stringContaining('use --once or --cron') } });
  });

  it('carries only the options that were given, so an update keeps everything else', () => {
    expect(parseSchedulesCommand('update', ['task-1', '--name', 'New name']).fields).toEqual({ name: 'New name' });
    expect(Object.keys(parseSchedulesCommand('update', ['task-1', '--model', 'default']).fields)).toEqual(['model_config_id']);
  });

  it('keeps cron and JSON schedules working and recommends quote-free forms in help', () => {
    expect(parseSchedulesCommand('create', ['--cron', '0 9 * * *']).fields.schedule).toEqual({ kind: 'cron', expression: '0 9 * * *' });
    expect(parseSchedulesCommand('update', ['task-1', '--schedule', '{"kind":"daily","time":"09:00"}']).fields.schedule)
      .toEqual({ kind: 'daily', time: '09:00' });
    expect(SCHEDULES_USAGE).toContain('--once 2027-01-01T09:00');
    expect(SCHEDULES_USAGE).not.toContain('{"kind":"once"');
  });
});

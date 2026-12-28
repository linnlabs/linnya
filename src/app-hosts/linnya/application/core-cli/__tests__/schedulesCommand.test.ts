import { describe, expect, it } from 'vitest';
import { SCHEDULES_USAGE } from '@app/schemas/linnya-command-usage';
import { ScheduledTaskCreateRequestSchema, type ScheduledCommand } from '@app/schemas/scheduled-tasks';
import { applyCommandPatch, parseSchedulesCommand } from '../functions/parseSchedulesCommand';

const NAMED = ['--name', '库存', '--cron', '*/5 * * * *'];

describe('linnya schedules arguments', () => {
  it('needs only the script for a complete command, and keeps each argument separate', () => {
    const { command } = parseSchedulesCommand('create', [...NAMED, '--entry', '同步.mjs', '--arg=--region', '--arg=华 东']);
    expect(command && applyCommandPatch(undefined, command))
      .toEqual({ program: 'node', entry: '同步.mjs', cwd: '.', args: ['--region', '华 东'], timeout_seconds: 60 });
    expect(() => parseSchedulesCommand('create', [...NAMED, '--entry', 'a.mjs', '--prompt', 'mix'])).toThrow(/--prompt/u);
  });

  it('changes only the named parts of a command, except that another program starts from the defaults', () => {
    const current: ScheduledCommand = { program: 'node', entry: 'a.mjs', cwd: '/库存', args: ['x'], timeout_seconds: 300 };
    const patch = (...args: string[]) => applyCommandPatch(current, parseSchedulesCommand('update', ['id', ...args]).command ?? {});
    expect(patch('--entry', 'b.mjs')).toEqual({ ...current, entry: 'b.mjs' });
    expect(patch('--arg=y', '--arg=z')).toEqual({ ...current, args: ['y', 'z'] });
    // 旧入口和参数是给原来那个程序的，不能带到新程序上。
    expect(patch('--program', '/usr/bin/python3')).toEqual({ program: '/usr/bin/python3', cwd: '.', args: [], timeout_seconds: 60 });
  });

  it('accepts a one-time schedule without any quotes', () => {
    const parsed = parseSchedulesCommand('create', ['--name', 'Reminder', '--prompt', 'Check the draft', '--once', '2027-01-01T09:00']);
    expect(parsed.fields.schedule).toEqual({ kind: 'once', date: '2027-01-01', time: '09:00' });
    expect(ScheduledTaskCreateRequestSchema.safeParse({ ...parsed.fields, project_id: 'project-1', agent: 'default',
      model_config_id: null, missed_policy: 'run_latest', permission_level: 'standard' }).success).toBe(true);
    expect(parseSchedulesCommand('update', ['id', '--once', '2027-01-01 09:00']).fields.schedule)
      .toEqual({ kind: 'once', date: '2027-01-01', time: '09:00' });
  });

  it('rejects malformed one-time values, more than one timing option, and JSON that lost its quotes in the shell', () => {
    const update = (...args: string[]) => () => parseSchedulesCommand('update', ['id', ...args]);
    expect(update('--once', 'tomorrow 9am')).toThrow(/YYYY-MM-DDTHH:MM/u);
    expect(update('--once', '2027-01-01T09:00', '--cron', '0 9 * * *')).toThrow(/only one/u);
    expect(update('--schedule', '{}', '--cron', '0 9 * * *')).toThrow(/only one/u);
    expect(update('--schedule', '{kind:once,date:2027-01-01,time:09:00}')).toThrow(/use --once or --cron/u);
  });

  it('carries only the options that were given, so an update keeps everything else', () => {
    expect(parseSchedulesCommand('update', ['task-1', '--name', 'New name']).fields).toEqual({ name: 'New name' });
    expect(Object.keys(parseSchedulesCommand('update', ['task-1', '--model', 'default']).fields)).toEqual(['model_config_id']);
  });

  it('keeps cron and JSON schedules working and recommends quote-free forms in help', () => {
    expect(parseSchedulesCommand('update', ['task-1', '--cron', '0 9 * * *']).fields.schedule).toEqual({ kind: 'cron', expression: '0 9 * * *' });
    expect(parseSchedulesCommand('update', ['task-1', '--schedule', '{"kind":"daily","time":"09:00"}']).fields.schedule)
      .toEqual({ kind: 'daily', time: '09:00' });
    expect(SCHEDULES_USAGE).toContain('--once 2027-01-01T09:00');
    expect(SCHEDULES_USAGE).not.toContain('{"kind":"once"');
  });
});

import { expect, it } from 'vitest';
import type { ScheduledCommandResult } from '@app/schemas/scheduled-tasks';
import { describeScheduledTaskNotice } from './describeScheduledTaskNotice';

const task = { task_id: 'task', task_name: '每日行业新闻', conversation_id: 'conversation' } as const;

it('标题是任务名，正文写结果', () => {
  expect(describeScheduledTaskNotice({ kind: 'completed', ...task }, true))
    .toEqual({ title: '每日行业新闻', body: '已完成，点击查看结果' });
  expect(describeScheduledTaskNotice({ kind: 'failed', ...task, reason: 'run_failed' }, true).body).toBe('运行未完成，点击查看原因');
  expect(describeScheduledTaskNotice({ kind: 'awaiting_approval', ...task }, true).body).toBe('正在等待你批准命令');
  expect(describeScheduledTaskNotice({ kind: 'awaiting_approval', ...task, interrupted: true }, true).body)
    .toBe('应用重启后批准已失效，点击查看');
  expect(describeScheduledTaskNotice({ kind: 'auto_paused', task_id: 'task', task_name: 'Brief', cause: 'unviewed' }, false))
    .toEqual({ title: 'Brief', body: 'Paused because results remained unread for 14 days' });
});

it('本地命令没完成时直接写出原因，不用点开才知道', () => {
  const failed = { kind: 'failed', task_id: 'task', task_name: '库存同步', conversation_id: null, reason: 'run_failed' } as const;
  const body = (command_result: ScheduledCommandResult, chinese = true) =>
    describeScheduledTaskNotice({ ...failed, command_result }, chinese).body;
  expect(body({ kind: 'exited', exit_code: 3, stderr: '缺少热度' })).toBe('运行未完成：进程退出码 3');
  expect(body({ kind: 'timed_out' })).toBe('运行未完成：执行超时');
  expect(body({ kind: 'killed_by_signal', signal: 'SIGSEGV' })).toBe('运行未完成：进程异常终止（SIGSEGV）');
  expect(body({ kind: 'entry_unavailable' })).toBe('运行未完成：入口脚本不可用');
  expect(body({ kind: 'exited', exit_code: 3 }, false)).toBe('Run did not complete: Process exited with code 3');
});

it('外部 Agent 设好的任务要等用户启用', () => {
  const event = { kind: 'awaiting_enable', task_id: 'task', task_name: '库存同步' } as const;
  expect(describeScheduledTaskNotice(event, true)).toEqual({ title: '库存同步', body: '外部 Agent 新建或修改了此任务，等你启用' });
  expect(describeScheduledTaskNotice(event, false).body).toContain('Turn it on');
});

it('补跑汇总没有单个任务名', () => {
  expect(describeScheduledTaskNotice({ kind: 'catch_up', task_count: 3 }, true))
    .toEqual({ title: '正在补执行定时任务', body: '3 个错过的任务' });
});

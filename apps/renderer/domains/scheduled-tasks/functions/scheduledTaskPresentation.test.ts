import { describe, expect, it } from 'vitest';
import type { ScheduledCommandResult, ScheduledTask, ScheduledTaskRun } from '@app/schemas/scheduled-tasks';
import { SCHEDULED_TASK_MESSAGE_CATALOG, SCHEDULED_TASK_MESSAGE_FALLBACKS } from '../definitions/scheduledTaskMessageCatalog';
import type { ScheduledTaskMessageResolver } from '../definitions/scheduledTaskMessages';
import {
  buildScheduledTaskCreatePayload,
  buildScheduledTaskUpdatePayload,
  createCommandDraft,
  formatCommandLine,
  summarizeCommandDetails,
  validateCommandDraft,
} from './commandDraft';
import {
  applyCommandScheduleMode,
  commandScheduleModeFromSchedule,
  createScheduleDraft,
  scheduleFromDraft,
  toLocalMonthRange,
} from './scheduleDraft';
import { formatScheduledTaskNotification } from './formatScheduledTaskNotification';
import {
  findActiveCommandRun,
  formatCommandDuration,
  groupTasksByProject,
  pickDefaultSelectedCommandRunId,
  presentRun,
  presentTaskState,
  resolveTaskBanner,
  runTriggerLabel,
} from './presentScheduledTask';
import {
  presentWatchStatus,
  resolveCommandWatchFolderForSave,
  resolveTaskWatchStatus,
  supportsFolderWatch,
} from './folderWatch';
import { ensureScheduledTasksRuntimeLocalizationRegistered } from '../orchestration/ensureScheduledTasksRuntimeLocalizationRegistered';
import { ensureScheduledTasksLocalizationRegistered } from '../orchestration/ensureScheduledTasksLocalizationRegistered';

const message: ScheduledTaskMessageResolver = (key, params) =>
  SCHEDULED_TASK_MESSAGE_FALLBACKS[key].replace(/\{(\w+)\}/gu, (_, name: string) => String(params?.[name] ?? ''));

// 2026-11-23 周一 10:00（本地时间）
const now = new Date(2026, 10, 23, 10, 0);

function run(overrides: Partial<ScheduledTaskRun>): ScheduledTaskRun {
  return {
    id: 'r1', task_id: 't1', planned_at: now.getTime(), trigger: 'schedule', status: 'completed', reason: null,
    skipped_count: 1, started_at: now.getTime(), ended_at: now.getTime() + 3 * 60_000, conversation_id: 'c1',
    run_id: 'run1', permission_level: 'standard', model_config_id: null, total_tokens: 12_000, unread: false,
    ...overrides,
  };
}

describe('表单草稿', () => {
  it('新任务默认工作日 9 点，一次性默认明天', () => {
    const draft = createScheduleDraft(null, now);
    expect(scheduleFromDraft(draft)).toEqual({ kind: 'weekdays', time: '09:00' });
    expect(scheduleFromDraft({ ...draft, kind: 'once' })).toEqual({ kind: 'once', date: '2026-11-24', time: '09:00' });
    expect(draft.weekdays).toEqual([1]);
  });

  it('切换方式不丢别的字段，保存只取当前方式', () => {
    const draft = createScheduleDraft({ kind: 'monthly', day: 15, time: '08:30' }, now);
    expect(scheduleFromDraft({ ...draft, kind: 'daily' })).toEqual({ kind: 'daily', time: '08:30' });
    expect(scheduleFromDraft(draft)).toEqual({ kind: 'monthly', day: 15, time: '08:30' });
    expect(scheduleFromDraft({ ...draft, kind: 'cron', expression: ' 0  9 * *  1-5 ' }))
      .toEqual({ kind: 'cron', expression: '0 9 * * 1-5' });
  });

  it('与预设等价的 cron 按预设打开、存成预设，原表达式留在草稿里', () => {
    const draft = createScheduleDraft({ kind: 'cron', expression: '30 8 * * 1-5' }, now);
    expect(draft.kind).toBe('weekdays');
    expect(draft.time).toBe('08:30');
    expect(scheduleFromDraft(draft)).toEqual({ kind: 'weekdays', time: '08:30' });
    expect(scheduleFromDraft({ ...draft, kind: 'cron' })).toEqual({ kind: 'cron', expression: '30 8 * * 1-5' });
    expect(createScheduleDraft({ kind: 'cron', expression: '0 9 1,15 * *' }, now).kind).toBe('cron');
  });

  it('月历按整月问运行日期，平闰年与大小月的末尾都对', () => {
    expect(toLocalMonthRange(new Date(2026, 10, 25))).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(toLocalMonthRange(new Date(2028, 1, 1))).toEqual({ from: '2028-02-01', to: '2028-02-29' });
  });
});

describe('状态与运行记录', () => {
  it('启用任务显示下次时间；等审批给去处理', () => {
    expect(presentTaskState({ state: 'scheduled' }, message, '明天 9:00')).toEqual({ text: '下次 明天 9:00', tone: 'neutral' });
    expect(presentTaskState({ state: 'paused_agent_deleted' }, message, null)).toEqual({
      text: 'Agent 已删除，已停用',
      tone: 'warning',
    });
    const banner = resolveTaskBanner({
      state: 'awaiting_approval',
      agent_unavailable: true,
      model_unavailable: true,
      model_config_id: null,
      consecutive_failures: 3,
    }, message);
    expect(banner?.action.kind).toBe('open_approval');
    expect(resolveTaskBanner({
      state: 'scheduled',
      agent_unavailable: false,
      model_unavailable: true,
      model_config_id: 'm1',
      consecutive_failures: 0,
    }, message)?.action?.kind).toBe('edit');
    expect(resolveTaskBanner({
      state: 'scheduled',
      agent_unavailable: false,
      model_unavailable: false,
      model_config_id: null,
      consecutive_failures: 0,
    }, message)).toBeNull();
  });

  it('提示条优先级：等待审批 > Agent 已删除 > 连续失败 / 未查看 > 模型不可用；已结束不显示', () => {
    const deletedOverFailures = resolveTaskBanner({
      state: 'paused_after_failures',
      agent_unavailable: true,
      model_unavailable: true,
      model_config_id: 'm1',
      consecutive_failures: 5,
    }, message);
    expect(deletedOverFailures).toEqual({
      text: '所用的 Agent 已删除，任务不会运行。可在 Agent 页恢复它，或更换 Agent。',
      tone: 'warning',
      action: { kind: 'edit', label: '更换 Agent' },
    });

    expect(resolveTaskBanner({
      state: 'finished',
      agent_unavailable: true,
      model_unavailable: true,
      model_config_id: 'm1',
      consecutive_failures: 0,
    }, message)).toBeNull();

    expect(resolveTaskBanner({
      state: 'scheduled',
      agent_unavailable: false,
      model_unavailable: true,
      model_config_id: null,
      consecutive_failures: 0,
    }, message, { modelFromAgent: true })).toEqual({
      text: '所用的 Agent 指定的模型不可用，按计划运行时将失败。',
      tone: 'error',
      action: { kind: 'edit', label: '更换 Agent' },
    });

    expect(resolveTaskBanner({
      state: 'scheduled',
      agent_unavailable: false,
      model_unavailable: true,
      model_config_id: null,
      consecutive_failures: 0,
    }, message)).toEqual({
      text: '默认模型不可用，按计划运行时将失败。',
      tone: 'error',
      action: { kind: 'edit', label: '更换模型' },
    });
  });

  it('完成只写用时或排队多久，其余写状态和原因', () => {
    expect(presentRun(run({}), message, 'zh-CN')).toEqual({ resultText: '用时 3 分钟', tone: 'success', triggerText: null, lateStartAt: null });
    const late = { started_at: now.getTime() + 7 * 60_000, ended_at: now.getTime() + 9 * 60_000 };
    expect(presentRun(run(late), message, 'zh-CN')).toMatchObject({ resultText: '运行名额已满，排队 7 分钟', lateStartAt: null });
    expect(presentRun(run({ ...late, status: 'failed', reason: 'run_failed' }), message, 'zh-CN'))
      .toMatchObject({ resultText: '失败：运行失败', lateStartAt: late.started_at });
    expect(presentRun(run({ ...late, trigger: 'catch_up' }), message, 'zh-CN')).toMatchObject({ resultText: '用时 2 分钟', lateStartAt: late.started_at });
    const skipped = presentRun(run({ status: 'skipped', reason: 'app_not_running', skipped_count: 3, started_at: null, ended_at: null }), message, 'zh-CN');
    expect(skipped).toEqual({ resultText: '跳过：应用未运行，共 3 次', tone: 'muted', triggerText: null, lateStartAt: null });
    expect(presentRun(run({ status: 'running', ended_at: null }), message, 'zh-CN').resultText).toBe('运行中');
    expect(presentRun(run({ status: 'failed', reason: 'model_unavailable' }), message, 'zh-CN').resultText).toBe('失败：模型不可用');
    expect(presentRun(run({ trigger: 'manual' }), message, 'zh-CN').triggerText).toBe('手动运行');
  });

  it('当前项目在前，其他项目按名称排', () => {
    const task = (id: string, projectId: string) => ({ id, project_id: projectId }) as ScheduledTask;
    const names: Record<string, string> = { a: '市场研究', b: '个人事务', c: '团队运营' };
    const grouped = groupTasksByProject([task('1', 'c'), task('2', 'a'), task('3', 'b'), task('4', 'gone')], 'a', id => names[id] ?? null, 'zh-CN');
    expect(grouped.map(group => group.projectId)).toEqual(['a', 'b', 'c', 'gone']);
    expect(grouped[0]?.tasks.map(item => item.id)).toEqual(['2']);
  });

  it('当前项目没有任务时不留空组', () => {
    const task = { id: '1', project_id: 'b' } as ScheduledTask;
    expect(groupTasksByProject([task], 'a', id => id, 'zh-CN').map(group => group.projectId)).toEqual(['b']);
    expect(groupTasksByProject([], 'a', id => id, 'zh-CN')).toEqual([]);
  });
});

describe('前台通知文案', () => {
  const base = { kind: 'awaiting_approval', task_id: 't1', task_name: '每日简报', conversation_id: 'c1' } as const;

  it('等待批准与重启后批准失效分开说明，都提醒用户而不是报错', () => {
    expect(formatScheduledTaskNotification(base, message, 'zh-CN')).toEqual({ text: '定时任务“每日简报”正在等待你批准命令。', type: 'warning' });
    expect(formatScheduledTaskNotification({ ...base, interrupted: true }, message, 'zh-CN')).toEqual({
      text: '定时任务“每日简报”的待审批请求因应用重启已失效，请打开对话查看。', type: 'warning',
    });
    // 命令任务没有对话，不能让用户去找一个不存在的对话。
    expect(formatScheduledTaskNotification({ ...base, conversation_id: null }, message, 'zh-CN').text).toBe('定时任务“每日简报”正在等待你批准命令。');
    expect(formatScheduledTaskNotification({ ...base, conversation_id: null, interrupted: true }, message, 'zh-CN').text)
      .toBe('定时任务“每日简报”的待审批请求因应用重启已失效，请在定时任务中查看。');
  });

  it('外部 Agent 设好任务时，说清还没有运行、要用户做什么', () => {
    expect(formatScheduledTaskNotification({ kind: 'awaiting_enable', task_id: 't1', task_name: '库存同步' }, message, 'zh-CN'))
      .toEqual({ text: '外部 Agent 新建或修改了定时任务“库存同步”，启用后才会按计划运行。', type: 'warning' });
  });

  it('本地命令没完成时直接写出原因；Agent 任务仍写运行原因', () => {
    const failed = { kind: 'failed', task_id: 't1', task_name: '库存同步', conversation_id: null, reason: 'run_failed' } as const;
    const causes: readonly [ScheduledCommandResult, string][] = [
      [{ kind: 'exited', exit_code: 3, stderr: '缺少热度' }, '进程退出码 3'],
      [{ kind: 'timed_out' }, '执行超时'],
      [{ kind: 'killed_by_signal', signal: 'SIGSEGV' }, '进程异常终止（SIGSEGV）'],
      [{ kind: 'entry_unavailable' }, '入口脚本不可用'],
      [{ kind: 'permission_denied' }, '权限被拒绝'],
    ];
    for (const [command_result, cause] of causes) {
      expect(formatScheduledTaskNotification({ ...failed, command_result }, message, 'zh-CN'))
        .toEqual({ text: `定时任务“库存同步”未完成：${cause}。`, type: 'error' });
    }
    expect(formatScheduledTaskNotification({ ...failed, conversation_id: 'c1', reason: 'model_unavailable' }, message, 'zh-CN').text)
      .toBe('定时任务“库存同步”未完成：模型不可用。');
  });
});

describe('时钟异常横幅文案', () => {
  it('说明系统显示的日期、到点不会运行与“立即运行”仍可用', () => {
    const text = message('scheduledTasks.clockAnomaly', { date: '1997年1月1日' });
    expect(text).toBe('检测到系统时间异常（当前显示为 1997年1月1日），恢复正常前不会按计划运行；“立即运行”仍可用。');
  });
});

describe('本地化目录注册', () => {
  it('先注册首屏运行时子集再注册整页视图文案时不发生键冲突', () => {
    expect(() => {
      ensureScheduledTasksRuntimeLocalizationRegistered();
      ensureScheduledTasksLocalizationRegistered();
    }).not.toThrow();
  });
});

describe('本地命令草稿、周期与呈现', () => {
  it('回显与校验保留独立参数边界，拒绝空字符与非法超时，并按执行方式隔离保存字段', () => {
    let seq = 0;
    const command = {
      program: 'node',
      entry: 'scripts/sync.mjs',
      cwd: '/workspace/商品 库存',
      args: ['华 东', '--flag=a b', '$(echo hello)', ''],
      timeout_seconds: 90,
    };
    const draft = createCommandDraft(command, () => ++seq);
    expect(draft.args.map(arg => arg.value)).toEqual(command.args);
    expect(formatCommandLine({ ...command, program: '/工作 目录/node', entry: '每日 库存.mjs', args: ['含 空格'] }))
      .toBe('"/工作 目录/node" "每日 库存.mjs" "含 空格"');
    expect(formatCommandLine(command)).toBe('node scripts/sync.mjs "华 东" "--flag=a b" "$(echo hello)" ""');
    expect(summarizeCommandDetails(draft, message)).toBe('4 个参数 · 目录 /workspace/商品 库存 · 超时 90 秒');

    const valid = validateCommandDraft(draft);
    expect(valid).toEqual({ ok: true, command });

    const withoutEntry = validateCommandDraft({ ...draft, entry: '   ' });
    expect(withoutEntry.ok).toBe(true);
    if (withoutEntry.ok) expect('entry' in withoutEntry.command).toBe(false);

    const invalid = validateCommandDraft({
      program: ' ',
      entry: 'ok\0bad',
      cwd: ' ',
      args: [{ id: 9, value: 'bad\0arg' }],
      timeoutSeconds: 601,
    });
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) {
      expect(invalid.hasDetailsError).toBe(true);
      expect(invalid.errors).toEqual({
        program: 'scheduledTasks.editor.commandProgramRequired',
        entry: 'scheduledTasks.editor.commandInvalidNullByte',
        cwd: 'scheduledTasks.editor.commandCwdRequired',
        args: 'scheduledTasks.editor.commandInvalidNullByte',
        timeoutSeconds: 'scheduledTasks.editor.commandTimeoutInvalid',
      });
    }

    const createPayload = buildScheduledTaskCreatePayload('p1', {
      mode: 'command',
      name: '同步库存',
      command,
      schedule: { kind: 'cron', expression: '*/5 * * * *' },
      missedPolicy: 'run_latest',
      permissionLevel: 'standard',
    });
    expect('prompt' in createPayload).toBe(false);
    expect('model_config_id' in createPayload).toBe(false);
    expect(createPayload).toMatchObject({ project_id: 'p1', command });

    const updatePayload = buildScheduledTaskUpdatePayload('t1', 2, {
      mode: 'command',
      name: '同步库存',
      command,
      schedule: { kind: 'cron', expression: '*/5 * * * *' },
      missedPolicy: 'skip',
      permissionLevel: 'read_only',
    });
    expect('prompt' in updatePayload).toBe(false);
    expect('agent' in updatePayload).toBe(false);
    expect('model_config_id' in updatePayload).toBe(false);
    expect(updatePayload).toMatchObject({ task_id: 't1', expected_revision: 2, command });
  });

  it('识别本地命令分钟快捷频率', () => {
    expect(commandScheduleModeFromSchedule({ kind: 'cron', expression: '*/15 * * * *' })).toBe('every_15m');
    expect(commandScheduleModeFromSchedule({ kind: 'cron', expression: '*/7 * * * *' })).toBe('recurrence');
    const draft = applyCommandScheduleMode(createScheduleDraft(null, now), 'every_5m');
    expect(scheduleFromDraft(draft)).toEqual({ kind: 'cron', expression: '*/5 * * * *' });
  });

  it('按真实命令结果呈现成功、非零退出、超时、目录/脚本/程序不可用、权限与中断', () => {
    const commandBanner = resolveTaskBanner({
      state: 'awaiting_approval',
      agent_unavailable: false,
      model_unavailable: false,
      model_config_id: null,
      consecutive_failures: 0,
      command: { program: 'node', cwd: '.', args: [], timeout_seconds: 60 },
    }, message);
    expect(commandBanner?.action.kind).toBe('command_approval');

    expect(presentRun(run({
      conversation_id: null,
      command_result: { kind: 'exited', exit_code: 0 },
    }), message, 'zh-CN')).toMatchObject({ resultText: '进程已正常退出（退出码 0）', tone: 'success' });

    const failures: readonly [ScheduledCommandResult, string][] = [
      [{ kind: 'exited', exit_code: 7, stderr: 'missing module' }, '失败：进程退出码 7'],
      [{ kind: 'killed_by_signal', signal: 'SIGKILL', stderr: 'out of memory' }, '失败：进程异常终止（SIGKILL）'],
      [{ kind: 'timed_out' }, '失败：执行超时'],
      [{ kind: 'directory_unavailable' }, '失败：工作目录不可用'],
      [{ kind: 'program_unavailable' }, '失败：程序不可用'],
      [{ kind: 'entry_unavailable' }, '失败：入口脚本不可用'],
      [{ kind: 'permission_denied' }, '失败：权限被拒绝'],
      [{ kind: 'approval_rejected' }, '失败：你已拒绝此次运行'],
      [{ kind: 'output_limit_exceeded' }, '失败：输出超出上限'],
      [{ kind: 'launch_failed' }, '失败：启动失败'],
    ];
    for (const [commandResult, expected] of failures) {
      expect(presentRun(run({
        status: 'failed',
        reason: 'run_failed',
        conversation_id: null,
        command_result: commandResult,
      }), message, 'zh-CN')).toMatchObject({ resultText: expected, tone: 'error' });
    }

    expect(presentRun(run({
      status: 'interrupted',
      reason: 'stopped_by_user',
      conversation_id: null,
      command_result: { kind: 'interrupted' },
    }), message, 'zh-CN')).toMatchObject({ resultText: '中断：你已停止此次运行', tone: 'warning' });
    expect(presentRun(run({
      status: 'interrupted',
      reason: null,
      conversation_id: null,
      command_result: { kind: 'interrupted' },
    }), message, 'zh-CN')).toMatchObject({ resultText: '中断：进程已中断', tone: 'warning' });
  });

  it('后续计划被跳过时仍能定位活动命令运行，并格式化命令耗时', () => {
    const skipped = run({ id: 'r-skip', status: 'skipped', reason: 'previous_awaiting_approval', conversation_id: null });
    const pending = run({ id: 'r-pending', status: 'awaiting_approval', conversation_id: null });
    const done = run({ id: 'r-done', status: 'completed', conversation_id: null });
    expect(findActiveCommandRun([skipped, pending, done], skipped)?.id).toBe('r-pending');
    const retry = { ...done, id: 'retry', trigger: 'manual' as const };
    expect(pickDefaultSelectedCommandRunId([retry, done], done.id, done.id)).toBe('retry');
    expect(pickDefaultSelectedCommandRunId([skipped, pending, done], done.id, pending.id)).toBe(done.id);
    expect(pickDefaultSelectedCommandRunId([skipped, pending, done], null)).toBe('r-pending');
    expect(pickDefaultSelectedCommandRunId([skipped, pending, done], 'r-done')).toBe('r-done');

    expect(formatCommandDuration(450, message)).toBe('不到 1 秒');
    expect(formatCommandDuration(1_400, message)).toBe('1.4 秒');
    expect(formatCommandDuration(65_000, message)).toBe('1 分 5 秒');
  });

  it('中英文文案字典键集合完全一致且非空', () => {
    const zh = SCHEDULED_TASK_MESSAGE_CATALOG.catalogs['zh-CN'] ?? {};
    const en = SCHEDULED_TASK_MESSAGE_CATALOG.catalogs['en-US'] ?? {};
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort());
    for (const key of Object.keys(zh)) {
      expect(zh[key]?.trim().length).toBeGreaterThan(0);
      expect(en[key]?.trim().length).toBeGreaterThan(0);
    }
  });

  it('周期本地命令目录触发：校验适用范围、保存字段、监听状态与 folder_change 运行来源', () => {
    expect(supportsFolderWatch('command', 'daily')).toBe(true);
    expect(supportsFolderWatch('command', 'cron')).toBe(true);
    expect(supportsFolderWatch('command', 'once')).toBe(false);
    expect(supportsFolderWatch('agent', 'daily')).toBe(false);

    expect(resolveCommandWatchFolderForSave({ watchFolder: true, scheduleKind: 'cron' })).toBe(true);
    expect(resolveCommandWatchFolderForSave({ watchFolder: false, scheduleKind: 'cron' })).toBeUndefined();
    expect(resolveCommandWatchFolderForSave({ watchFolder: false, scheduleKind: 'cron', previousWatchFolder: true })).toBe(false);
    expect(resolveCommandWatchFolderForSave({ watchFolder: true, scheduleKind: 'once', previousWatchFolder: true })).toBe(false);
    expect(resolveCommandWatchFolderForSave({ watchFolder: true, scheduleKind: 'once' })).toBeUndefined();

    const command = { program: 'node', entry: 'sync.mjs', cwd: '.', args: [], timeout_seconds: 60 };
    expect(buildScheduledTaskCreatePayload('p1', {
      mode: 'command',
      name: '目录同步',
      command,
      schedule: { kind: 'cron', expression: '*/5 * * * *' },
      missedPolicy: 'run_latest',
      permissionLevel: 'standard',
      watchFolder: true,
    })).toMatchObject({ watch_folder: true });

    expect(buildScheduledTaskUpdatePayload('t1', 3, {
      mode: 'command',
      name: '目录同步',
      command,
      schedule: { kind: 'cron', expression: '*/5 * * * *' },
      missedPolicy: 'run_latest',
      permissionLevel: 'standard',
      watchFolder: false,
    })).toMatchObject({ watch_folder: false });

    expect(resolveTaskWatchStatus({
      command,
      schedule: { kind: 'daily', time: '09:00' },
      enabled: true,
      state: 'scheduled',
      watch_folder: true,
      watch_status: 'watching',
    })).toBe('watching');
    expect(presentWatchStatus('watching', message)).toEqual({ text: '监听中', tone: 'success' });
    expect(presentWatchStatus('pending', message)).toEqual({ text: '等待运行', tone: 'progress' });
    expect(presentWatchStatus('unavailable', message)).toEqual({ text: '监听不可用', tone: 'error' });
    expect(presentWatchStatus('inactive', message)).toEqual({ text: '未生效', tone: 'muted' });
    expect(presentWatchStatus('off', message)).toEqual({ text: '已关闭', tone: 'muted' });

    expect(runTriggerLabel('folder_change', message)).toBe('文件夹变化');
    expect(presentRun(run({
      trigger: 'folder_change',
      conversation_id: null,
      command_result: { kind: 'exited', exit_code: 0 },
    }), message, 'zh-CN')).toMatchObject({
      triggerText: '文件夹变化',
      resultText: '进程已正常退出（退出码 0）',
      tone: 'success',
    });
  });
});

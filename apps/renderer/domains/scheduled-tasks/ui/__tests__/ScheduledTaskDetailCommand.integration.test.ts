// @vitest-environment jsdom

import { createPinia, setActivePinia } from 'pinia';
import { createApp, h, nextTick, reactive, type App } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  ScheduledCommand,
  ScheduledTask,
  ScheduledTaskDeleteResult,
  ScheduledTaskMutationResult,
  ScheduledTaskRun,
  ScheduledTasksListResult,
} from '@app/schemas/scheduled-tasks';

const mocks = vi.hoisted(() => ({
  list: vi.fn<() => Promise<ScheduledTasksListResult>>(),
  runs: vi.fn(),
  runNow: vi.fn(),
  controlCommand: vi.fn(),
  setEnabled: vi.fn(),
  update: vi.fn(),
  deleteTask: vi.fn(),
}));

vi.mock('../../adapters/scheduledTasksClient', () => ({
  scheduledTasksClient: {
    list: mocks.list,
    runs: mocks.runs,
    runNow: mocks.runNow,
    controlCommand: mocks.controlCommand,
    setEnabled: mocks.setEnabled,
    update: mocks.update,
    delete: mocks.deleteTask,
  },
}));

vi.mock('@/domains/settings/public', () => ({
  useSettingsLocalization: () => ({
    settingsMessage: (key: string) => ({
      'settings.commandPermission.level.readOnly': '只读',
      'settings.commandPermission.level.standard': '标准',
      'settings.commandPermission.level.fullAccess': '完全访问',
    }[key] ?? key),
  }),
}));

import ScheduledTaskDetail from '../ScheduledTaskDetail.vue';
import ScheduledTaskListRow from '../ScheduledTaskListRow.vue';
import DeleteScheduledTaskDialog from '../DeleteScheduledTaskDialog.vue';

const NOW = Date.UTC(2026, 11, 25, 3, 30);

const SAMPLE_COMMAND: ScheduledCommand = {
  program: 'node',
  entry: 'scripts/sync.mjs',
  cwd: '/project/商品 库存',
  args: ['华 东', '--mode=incremental'],
  timeout_seconds: 60,
};

function commandTask(overrides: Partial<ScheduledTask> = {}): ScheduledTask {
  return {
    id: 'cmd-1',
    project_id: 'p1',
    name: '同步商品库存',
    prompt: '',
    command: SAMPLE_COMMAND,
    agent: 'default',
    model_config_id: null,
    model_unavailable: false, agent_unavailable: false,
    schedule: { kind: 'cron', expression: '*/5 * * * *' },
    missed_policy: 'run_latest',
    permission_level: 'standard',
    enabled: true,
    state: 'scheduled',
    next_run_at: NOW + 300_000,
    last_run: null,
    consecutive_failures: 0,
    unread_count: 0,
    run_count: 5,
    storage_bytes: null,
    source: { kind: 'user' },
    created_at: NOW - 3_600_000,
    updated_at: NOW - 60_000,
    revision: 2,
    ...overrides,
  };
}

function commandRun(overrides: Partial<ScheduledTaskRun> = {}): ScheduledTaskRun {
  return {
    id: 'run-1',
    task_id: 'cmd-1',
    planned_at: NOW,
    trigger: 'schedule',
    status: 'completed',
    reason: null,
    skipped_count: 1,
    started_at: NOW,
    ended_at: NOW + 1_400,
    conversation_id: null,
    run_id: null,
    permission_level: 'standard',
    model_config_id: null,
    total_tokens: null,
    unread: false,
    command_result: { kind: 'exited', exit_code: 0 },
    ...overrides,
  };
}

async function flush(): Promise<void> {
  for (let i = 0; i < 5; i += 1) {
    await Promise.resolve();
    await nextTick();
  }
}

describe('本地命令任务详情、运行记录、审批、停止、故障与删除', () => {
  let app: App<Element> | undefined;
  let host: HTMLDivElement;

  beforeEach(() => {
    setActivePinia(createPinia());
    mocks.list.mockReset().mockResolvedValue({
      tasks: [],
      settings: { max_concurrent_runs: 5 },
      running_count: 0,
      scheduler_enabled: true,
    });
    mocks.runs.mockReset().mockResolvedValue({ runs: [], has_more: false });
    mocks.runNow.mockReset();
    mocks.controlCommand.mockReset().mockResolvedValue(true);
    mocks.setEnabled.mockReset();
    mocks.update.mockReset();
    mocks.deleteTask.mockReset().mockResolvedValue({ ok: true, stopped_runs: 1 } satisfies ScheduledTaskDeleteResult);
    host = document.createElement('div');
    document.body.append(host);
  });

  afterEach(() => {
    app?.unmount();
    host.remove();
    app = undefined;
  });

  function mountDetail(initialTask: ScheduledTask) {
    const emitted = { edit: 0, deleted: 0, openConversation: [] as string[] };
    const state = reactive({ task: initialTask });
    app = createApp({
      render: () => h(ScheduledTaskDetail, {
        task: state.task,
        projectName: '商品经营',
        resolveModelName: () => null,
        onBack: () => undefined,
        onEdit: () => { emitted.edit += 1; },
        onDeleted: () => { emitted.deleted += 1; },
        onOpenConversation: (conversationId: string) => emitted.openConversation.push(conversationId),
      }),
    });
    app.use(createPinia());
    app.mount(host);
    return { state, emitted };
  }

  it('列表行展示本地命令标签、5 分钟周期和程序入口，不渲染模型不可用错误', async () => {
    app = createApp({
      render: () => h(ScheduledTaskListRow, {
        task: commandTask(),
        onOpen: () => undefined,
        onEdit: () => undefined,
      }),
    });
    app.use(createPinia());
    app.mount(host);
    await flush();

    expect(host.textContent).toContain('同步商品库存');
    expect(host.textContent).toContain('本地命令');
    expect(host.textContent).toContain('每 5 分钟 · node scripts/sync.mjs');
    expect(host.textContent).not.toContain('模型不可用');
  });

  it.each(['queued', 'running', 'awaiting_approval'] as const)('已暂停的任务手动运行到 %s 时，列表和详情的开关仍是关', async state => {
    const task = commandTask({ enabled: false, state, next_run_at: null });
    app = createApp({
      render: () => h(ScheduledTaskListRow, { task, onOpen: () => undefined, onEdit: () => undefined }),
    });
    app.use(createPinia());
    app.mount(host);
    await flush();
    expect(host.querySelector<HTMLInputElement>('.switch-control-input')!.checked).toBe(false);
    app.unmount();

    mountDetail(task);
    await flush();
    const toggle = host.querySelector<HTMLInputElement>('.switch-control-input')!;
    expect(toggle.checked).toBe(false);
    // 关着的开关点一下是恢复，不是再暂停一次。
    mocks.setEnabled.mockResolvedValue({ ok: true, task: { ...task, enabled: true } } satisfies ScheduledTaskMutationResult);
    toggle.click();
    await flush();
    expect(mocks.setEnabled).toHaveBeenCalledWith('cmd-1', true);
  });

  it('外部 Agent 设好的任务写明等用户启用，核对命令后一点就启用', async () => {
    const task = commandTask({ enabled: false, state: 'awaiting_enable', next_run_at: null });
    app = createApp({
      render: () => h(ScheduledTaskListRow, { task, onOpen: () => undefined, onEdit: () => undefined }),
    });
    app.use(createPinia());
    app.mount(host);
    await flush();
    expect(host.querySelector('.scheduled-task-row__next')?.textContent).toBe('待启用');
    app.unmount();

    const { state } = mountDetail(task);
    await flush();
    const banner = host.querySelector('[data-testid="scheduled-task-banner"]')!;
    expect(banner.textContent).toContain('外部 Agent 新建或修改了此任务');
    expect(host.querySelector('[data-testid="scheduled-task-command-summary"]')?.textContent).toContain('scripts/sync.mjs');
    const enabled = { ...task, enabled: true, state: 'scheduled' as const };
    mocks.setEnabled.mockResolvedValue({ ok: true, task: enabled } satisfies ScheduledTaskMutationResult);
    const enable = [...banner.querySelectorAll('button')].find(button => button.textContent?.trim() === '启用')!;
    enable.click();
    await flush();
    expect(mocks.setEnabled).toHaveBeenCalledWith('cmd-1', true);
    state.task = enabled;
    await flush();
    expect(host.querySelector('[data-testid="scheduled-task-banner"]')).toBeNull();
  });

  it('批准后按标准权限运行的记录写明原为只读，任务自己的权限不变', async () => {
    const run = commandRun({ permission_level: 'standard', permission_raised_from: 'read_only' });
    mocks.runs.mockResolvedValue({ runs: [run], has_more: false });
    mountDetail(commandTask({ permission_level: 'read_only', last_run: run }));
    await flush();
    expect(host.querySelector('[data-testid="scheduled-command-permission"]')?.textContent).toBe('标准（原为只读，经批准仅本次放宽）');
    // 列表行只写这次和任务不一样的档位。
    expect(host.querySelector('[data-testid="scheduled-task-run"] .scheduled-task-run__level')?.textContent).toBe('标准');
  });

  it('用户拒绝的运行写明是自己拒绝的，没有启动就不写耗时；策略拒绝另有说法', async () => {
    mocks.runs.mockResolvedValue({ runs: [
      commandRun({ id: 'r-rejected', status: 'failed', reason: 'run_failed', started_at: null, ended_at: NOW + 20_000,
        permission_level: 'read_only', command_result: { kind: 'approval_rejected' } }),
      commandRun({ id: 'r-denied', planned_at: NOW - 1_000, status: 'failed', reason: 'run_failed',
        permission_level: 'read_only', command_result: { kind: 'permission_denied' } }),
    ], has_more: false });
    mountDetail(commandTask({ permission_level: 'read_only' }));
    await flush();
    const text = (id: string) => host.querySelector(`[data-testid="${id}"]`)?.textContent;
    expect(text('scheduled-command-process-pill')).toContain('你已拒绝此次运行');
    expect(text('scheduled-command-result-notice')).toContain('本地命令未执行');
    expect(text('scheduled-command-duration')).toBe('—');
    expect(text('scheduled-command-permission')).toBe('只读');

    host.querySelectorAll<HTMLButtonElement>('[data-testid="scheduled-task-run"]')[1]!.click();
    await flush();
    expect(text('scheduled-command-process-pill')).toContain('权限被拒绝');
    expect(text('scheduled-command-result-notice')).toContain('命令权限策略');
    expect(text('scheduled-command-result-notice')).not.toContain('审批');
  });

  it('待审批命令（含后续跳过记录）可查看冻结参数，并执行本次标准权限允许或拒绝', async () => {
    const pendingRun = commandRun({
      id: 'run-awaiting',
      planned_at: NOW - 300_000,
      status: 'awaiting_approval',
      ended_at: null,
      command_result: undefined,
      pending_command: SAMPLE_COMMAND,
    });
    const skippedRun = commandRun({
      id: 'run-skipped',
      planned_at: NOW,
      status: 'skipped',
      reason: 'previous_awaiting_approval',
      started_at: null,
      ended_at: null,
      command_result: undefined,
    });
    mocks.runs.mockResolvedValue({ runs: [skippedRun, pendingRun], has_more: false });

    const task = commandTask({ state: 'awaiting_approval', last_run: skippedRun });
    mocks.list.mockResolvedValue({
      tasks: [commandTask({ state: 'running', last_run: { ...pendingRun, status: 'running', pending_command: undefined } })],
      settings: { max_concurrent_runs: 5 },
      running_count: 1,
      scheduler_enabled: true,
    });

    mountDetail(task);
    await flush();

    // 默认聚焦到真实待批准运行，展示完整冻结命令与独立参数。
    expect(host.querySelector('[data-testid="scheduled-task-banner"]')?.textContent).toContain('本次运行按标准权限执行');
    expect(host.querySelector('[data-testid="scheduled-command-pending"]')).not.toBeNull();
    expect([...host.querySelectorAll('[data-testid="scheduled-command-pending-arg"]')].map(el => el.textContent))
      .toEqual(['"华 东"', '--mode=incremental']);

    // 点横幅“本次按标准权限允许”调用真实 controlCommand。
    host.querySelector<HTMLButtonElement>('[data-testid="scheduled-task-banner-allow-once"]')!.click();
    await flush();
    expect(mocks.controlCommand).toHaveBeenCalledWith({
      task_id: 'cmd-1',
      run_id: 'run-awaiting',
      action: 'allow_once',
    });

    // 点详情区“拒绝”同样走真实 controlCommand。
    host.querySelector<HTMLButtonElement>('[data-testid="scheduled-command-inspector-reject"]')!.click();
    await flush();
    expect(mocks.controlCommand).toHaveBeenCalledWith({
      task_id: 'cmd-1',
      run_id: 'run-awaiting',
      action: 'reject',
    });
  });

  it('运行中命令可从顶部或详情区停止，立即运行直接触发真实 runNow', async () => {
    const runningRun = commandRun({
      id: 'run-active',
      status: 'running',
      ended_at: null,
      command_result: undefined,
    });
    mocks.runs.mockResolvedValue({ runs: [runningRun], has_more: false });
    const task = commandTask({ state: 'running', last_run: runningRun });
    mocks.runNow.mockResolvedValue({ ok: true, task } satisfies ScheduledTaskMutationResult);

    mountDetail(task);
    await flush();

    host.querySelector<HTMLButtonElement>('[data-testid="scheduled-task-run-now"]')!.click();
    await flush();
    expect(mocks.runNow).toHaveBeenCalledWith('cmd-1');

    host.querySelector<HTMLButtonElement>('[data-testid="scheduled-task-stop-command"]')!.click();
    await flush();
    expect(mocks.controlCommand).toHaveBeenCalledWith({
      task_id: 'cmd-1',
      run_id: 'run-active',
      action: 'stop',
    });
  });

  it('中断不覆盖已提交的回执，重放、拒绝和未确认分别显示', async () => {
    const target = { pluginId: 'base', targetId: 'stock', ruleId: 'sync' };
    const confirmed = {
      status: 'committed', targetName: '库存', ruleName: '仓库同步', sourceId: 'stock', committedAt: 1,
      createdCount: 3, changedCount: 2, unchangedCount: 1, replayed: false,
    } as const;
    const run = commandRun({ status: 'interrupted', command_result: { kind: 'interrupted' }, deliveries: [
      { ...target, batchId: 'one', result: confirmed },
      { ...target, batchId: 'one', result: { ...confirmed, replayed: true } },
      { ...target, batchId: 'two', result: { status: 'rejected', code: 'paused', message: '来源已暂停' } },
      { ...target, batchId: 'three', result: { status: 'unconfirmed' } },
    ] });
    mocks.runs.mockResolvedValue({ runs: [run], has_more: false });
    mountDetail(commandTask({ last_run: run }));
    await flush();
    const receipts = Array.from(host.querySelectorAll('[data-testid="scheduled-command-receipt"]'), el => el.textContent);
    expect(receipts).toHaveLength(4);
    expect(receipts[0]).toContain('库存 · 仓库同步');
    expect(receipts[0]).toContain('新增 3 行，更新 2 行，未变 1 行');
    expect(receipts[1]).toContain('本次未重复写入');
    expect(receipts[1]).not.toContain('新增 3 行');
    expect(receipts[2]).toContain('来源已暂停');
    expect(receipts[3]).toContain('未确认');
    expect(receipts[3]).toContain('批次 three');
    expect(host.querySelector('[data-testid="scheduled-command-process-only-note"]')).toBeNull();
  });

  it('运行记录切换可见成功、非零 stderr、超时、目录/脚本/程序不可用、权限拒绝和中断，不伪造写入回执或标准输出', async () => {
    const runs: readonly ScheduledTaskRun[] = [
      commandRun({
        id: 'r-ok',
        planned_at: NOW,
        status: 'completed',
        command_result: { kind: 'exited', exit_code: 0 },
      }),
      commandRun({
        id: 'r-nonzero',
        planned_at: NOW - 1_000,
        status: 'failed',
        reason: 'run_failed',
        command_result: { kind: 'exited', exit_code: 7, stderr: 'Error: missing inventory token' },
      }),
      commandRun({
        id: 'r-timeout',
        planned_at: NOW - 2_000,
        status: 'failed',
        reason: 'run_failed',
        command_result: { kind: 'timed_out' },
      }),
      commandRun({
        id: 'r-dir',
        planned_at: NOW - 3_000,
        status: 'failed',
        reason: 'run_failed',
        command_result: { kind: 'directory_unavailable' },
      }),
      commandRun({
        id: 'r-entry',
        planned_at: NOW - 4_000,
        status: 'failed',
        reason: 'run_failed',
        command_result: { kind: 'entry_unavailable' },
      }),
      commandRun({
        id: 'r-prog',
        planned_at: NOW - 5_000,
        status: 'failed',
        reason: 'run_failed',
        command_result: { kind: 'program_unavailable' },
      }),
      commandRun({
        id: 'r-perm',
        planned_at: NOW - 6_000,
        status: 'failed',
        reason: 'run_failed',
        command_result: { kind: 'permission_denied' },
      }),
      commandRun({
        id: 'r-int',
        planned_at: NOW - 7_000,
        status: 'interrupted',
        reason: 'stopped_by_user',
        command_result: { kind: 'interrupted' },
      }),
      commandRun({
        id: 'r-output',
        planned_at: NOW - 8_000,
        status: 'failed',
        reason: 'run_failed',
        command_result: { kind: 'output_limit_exceeded' },
      }),
      commandRun({
        id: 'r-launch',
        planned_at: NOW - 9_000,
        status: 'failed',
        reason: 'run_failed',
        command_result: { kind: 'launch_failed' },
      }),
    ];
    mocks.runs.mockResolvedValue({ runs, has_more: false });

    const { emitted } = mountDetail(commandTask({ last_run: runs[0] }));
    await flush();

    // 默认选中成功记录：只陈述进程退出结果，不伪造写入回执或标准输出。
    expect(host.querySelector('[data-testid="scheduled-command-exit-code"]')?.textContent).toBe('0');
    expect(host.querySelector('[data-testid="scheduled-command-process-only-note"]')?.textContent)
      .toContain('不包含目标表格或外部系统的写入回执');
    expect(host.textContent).not.toContain('标准输出');
    expect(host.textContent).not.toContain('确认写入');
    expect(host.querySelector('[data-testid="scheduled-command-stderr"]')).toBeNull();

    const rowButtons = [...host.querySelectorAll<HTMLButtonElement>('[data-testid="scheduled-task-run"]')];
    expect(rowButtons).toHaveLength(runs.length);

    // 非零退出带 stderr 摘要。
    rowButtons[1]!.click();
    await flush();
    expect(host.querySelector('[data-testid="scheduled-command-exit-code"]')?.textContent).toBe('7');
    expect(host.querySelector('[data-testid="scheduled-command-stderr"]')?.textContent).toContain('missing inventory token');

    // 超时。
    rowButtons[2]!.click();
    await flush();
    expect(host.querySelector('[data-testid="scheduled-command-process-pill"]')?.textContent).toContain('执行超时');
    expect(host.querySelector('[data-testid="scheduled-command-result-notice"]')?.textContent).toContain('超时');

    // 目录不可用 + 快捷编辑入口。
    rowButtons[3]!.click();
    await flush();
    expect(host.querySelector('[data-testid="scheduled-command-process-pill"]')?.textContent).toContain('工作目录不可用');
    host.querySelector<HTMLButtonElement>('[data-testid="scheduled-command-inspector-edit"]')!.click();
    expect(emitted.edit).toBe(1);

    // 入口脚本不可用。
    rowButtons[4]!.click();
    await flush();
    expect(host.querySelector('[data-testid="scheduled-command-process-pill"]')?.textContent).toContain('入口脚本不可用');

    // 程序不可用。
    rowButtons[5]!.click();
    await flush();
    expect(host.querySelector('[data-testid="scheduled-command-process-pill"]')?.textContent).toContain('程序不可用');

    // 权限被拒绝。
    rowButtons[6]!.click();
    await flush();
    expect(host.querySelector('[data-testid="scheduled-command-process-pill"]')?.textContent).toContain('权限被拒绝');

    // 用户中断。
    rowButtons[7]!.click();
    await flush();
    expect(host.querySelector('[data-testid="scheduled-command-result-notice"]')?.textContent).toContain('你已停止此次运行');

    // 输出超出上限。
    rowButtons[8]!.click();
    await flush();
    expect(host.querySelector('[data-testid="scheduled-command-process-pill"]')?.textContent).toContain('输出超出上限');

    // 启动失败。
    rowButtons[9]!.click();
    await flush();
    expect(host.querySelector('[data-testid="scheduled-command-process-pill"]')?.textContent).toContain('启动失败');
  });

  it('删除本地命令任务不误称保留定时对话，运行中提供停止勾选，待审批说明取消审批', async () => {
    const confirmed: boolean[] = [];
    const state = reactive({ task: commandTask({ state: 'running', run_count: 3 }) });
    app = createApp({
      render: () => h(DeleteScheduledTaskDialog, {
        visible: true,
        task: state.task,
        busy: false,
        onConfirm: (stopRunning: boolean) => confirmed.push(stopRunning),
        onCancel: () => undefined,
      }),
    });
    app.use(createPinia());
    app.mount(host);
    await flush();

    const dialogText = document.body.textContent ?? '';
    expect(dialogText).toContain('3 条运行记录将一并清除');
    expect(dialogText).not.toContain('定时对话');
    const checkbox = document.body.querySelector<HTMLInputElement>('input[type="checkbox"]');
    expect(checkbox).not.toBeNull();
    checkbox!.click();
    await flush();
    const deleteBtn = [...document.body.querySelectorAll<HTMLButtonElement>('button')].find(btn => btn.textContent?.trim() === '删除');
    deleteBtn!.click();
    await flush();
    expect(confirmed).toEqual([true]);

    // 待审批状态删除：提示取消审批且不显示容易误解的停止运行勾选框。
    state.task = commandTask({ state: 'awaiting_approval', run_count: 1 });
    await flush();
    expect(document.body.textContent).toContain('待批准的本地命令');
    expect(document.body.querySelector('input[type="checkbox"]')).toBeNull();
  });

  it('保持现有 Agent 任务详情与对话跳转行为不变，不挂载本地命令详情面板', async () => {
    const agentTask: ScheduledTask = {
      id: 'agent-1',
      project_id: 'p1',
      name: '每日行业简报',
      prompt: '整理今日新闻要点',
      agent: 'research',
      model_config_id: 'm1',
      model_unavailable: false, agent_unavailable: false,
      schedule: { kind: 'daily', time: '09:00' },
      missed_policy: 'run_latest',
      permission_level: 'standard',
      enabled: true,
      state: 'scheduled',
      next_run_at: NOW + 3_600_000,
      last_run: null,
      consecutive_failures: 0,
      unread_count: 0,
      run_count: 1,
      storage_bytes: 2048,
      source: { kind: 'user' },
      created_at: NOW - 86_400_000,
      updated_at: NOW - 3_600_000,
      revision: 1,
    };
    const agentRun = commandRun({
      id: 'agent-run-1',
      task_id: 'agent-1',
      conversation_id: 'conv-1',
      run_id: 'r-1',
      command_result: undefined,
      total_tokens: 4_200,
    });
    mocks.runs.mockResolvedValue({ runs: [agentRun], has_more: false });

    const { emitted } = mountDetail(agentTask);
    await flush();

    expect(host.textContent).toContain('整理今日新闻要点');
    expect(host.querySelector('[data-testid="scheduled-command-run-inspector"]')).toBeNull();
    host.querySelector<HTMLButtonElement>('[data-testid="scheduled-task-run"]')!.click();
    expect(emitted.openConversation).toEqual(['conv-1']);
  });

  it('本地命令详情展示目录触发状态与原因、区分暂停整条/关闭目录/终止本次，并标出 folder_change 运行来源', async () => {
    const folderRun = commandRun({
      id: 'run-folder-1',
      trigger: 'folder_change',
      status: 'running',
      ended_at: null,
      command_result: undefined,
    });
    mocks.runs.mockResolvedValue({ runs: [folderRun], has_more: false });

    const watchedTask = commandTask({
      state: 'running',
      revision: 6,
      last_run: folderRun,
      watch_folder: true,
      watch_status: 'unavailable',
      watch_reason: 'directory_unavailable',
    });

    // 列表行展示目录触发状态标签。
    app = createApp({
      render: () => h(ScheduledTaskListRow, { task: watchedTask, onOpen: () => undefined, onEdit: () => undefined }),
    });
    app.use(createPinia());
    app.mount(host);
    await flush();
    expect(host.querySelector('[data-testid="scheduled-task-row-watch"]')?.textContent).toContain('监听不可用');
    app.unmount();

    // 详情页展示目录监听状态、原因、规则及三种操作的区分说明。
    mountDetail(watchedTask);
    await flush();
    expect(host.querySelector('[data-testid="scheduled-task-watch-status"]')?.textContent?.trim()).toBe('监听不可用');
    expect(host.querySelector('[data-testid="scheduled-task-watch-reason"]')?.textContent?.trim()).toContain('无法访问工作目录');
    expect(host.querySelector('[data-testid="scheduled-task-watch-control-hint"]')?.textContent).toContain('关闭目录触发');
    expect(host.querySelector('[data-testid="scheduled-task-watch-control-hint"]')?.textContent).toContain('暂停整条任务');
    expect(host.querySelector('[data-testid="scheduled-task-watch-control-hint"]')?.textContent).toContain('停止运行仅终止当前这一次');

    // 运行记录行与详情区均明确标出「文件夹变化」运行来源。
    expect(host.querySelector('[data-testid="scheduled-task-run"]')?.textContent).toContain('文件夹变化');
    expect(host.querySelector('[data-testid="scheduled-command-trigger"]')?.textContent?.trim()).toBe('文件夹变化');

    // 单独点击「关闭目录触发」只发 update({ watch_folder: false })，不调用 setEnabled 或 stop。
    mocks.update.mockResolvedValueOnce({
      ok: true,
      task: { ...watchedTask, watch_folder: false, watch_status: 'off', watch_reason: undefined, revision: 7 },
    } satisfies ScheduledTaskMutationResult);
    host.querySelector<HTMLButtonElement>('[data-testid="scheduled-task-watch-toggle"]')!.click();
    await flush();
    expect(mocks.update).toHaveBeenCalledWith({
      task_id: 'cmd-1',
      expected_revision: 6,
      watch_folder: false,
    });
    expect(mocks.setEnabled).not.toHaveBeenCalled();
    expect(mocks.controlCommand).not.toHaveBeenCalled();
  });
});

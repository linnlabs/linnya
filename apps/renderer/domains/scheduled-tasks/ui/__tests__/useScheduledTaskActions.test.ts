import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScheduledTask } from '@app/schemas/scheduled-tasks';
import { useNotificationStore } from '@/app/notification';

const mocks = vi.hoisted(() => ({
  runNow: vi.fn(),
  setEnabled: vi.fn(),
  controlCommand: vi.fn(),
  list: vi.fn(),
  update: vi.fn(),
}));

vi.mock('../../adapters/scheduledTasksClient', () => ({
  scheduledTasksClient: {
    runNow: mocks.runNow,
    setEnabled: mocks.setEnabled,
    controlCommand: mocks.controlCommand,
    list: mocks.list,
    update: mocks.update,
  },
}));

vi.mock('../useScheduledTaskLocalization', () => ({
  useScheduledTaskLocalization: () => ({
    scheduledTaskMessage: (key: string, params?: Record<string, string | number>) => (
      params ? `${key}:${JSON.stringify(params)}` : key
    ),
  }),
}));

import { useScheduledTaskActions } from '../useScheduledTaskActions';
import { useScheduledTasksStore } from '../../store/scheduledTasksStore';

function task(state: ScheduledTask['state']): ScheduledTask {
  return {
    id: 't1',
    project_id: 'p1',
    name: '每日简报',
    prompt: '汇总新闻',
    agent: 'default',
    model_config_id: null,
    model_unavailable: false,
    agent_unavailable: false,
    schedule: { kind: 'daily', time: '09:00' },
    missed_policy: 'run_latest',
    permission_level: 'standard',
    enabled: true,
    state,
    next_run_at: null,
    last_run: null,
    consecutive_failures: 0,
    unread_count: 0,
    run_count: 0,
    storage_bytes: null,
    source: { kind: 'user' },
    created_at: 0,
    updated_at: 0,
    revision: 1,
  };
}

describe('定时任务立即运行提示', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    mocks.runNow.mockReset();
    mocks.setEnabled.mockReset();
    mocks.controlCommand.mockReset();
    mocks.update.mockReset();
    mocks.list.mockReset().mockResolvedValue({
      tasks: [],
      settings: { max_concurrent_runs: 5 },
      running_count: 0,
      scheduler_enabled: true,
    });
  });

  it('真正开始运行时不弹成功提示', async () => {
    mocks.runNow.mockResolvedValue({ ok: true, task: task('running') });
    const actions = useScheduledTaskActions(() => task('scheduled'));

    await actions.runNow();

    expect(useNotificationStore().visible).toEqual([]);
    expect(useScheduledTasksStore().taskById('t1')?.state).toBe('running');
  });

  it('进入排队时只提示已排队', async () => {
    mocks.runNow.mockResolvedValue({ ok: true, task: task('queued') });
    const actions = useScheduledTaskActions(() => task('scheduled'));

    await actions.runNow();

    expect(useNotificationStore().visible.map(item => item.message)).toEqual(['scheduledTasks.runNow.queued']);
  });

  it('失败时只留失败提示，不再弹已开始', async () => {
    mocks.runNow.mockResolvedValue({ ok: false, code: 'model_unavailable', message: '模型不可用' });
    const actions = useScheduledTaskActions(() => task('scheduled'));

    await actions.runNow();

    expect(useNotificationStore().visible.map(item => item.message)).toEqual([
      'scheduledTasks.actionFailed:{"reason":"模型不可用"}',
    ]);
    expect(useNotificationStore().visible[0]?.type).toBe('error');
    expect(useScheduledTasksStore().taskById('t1')).toBeNull();
  });

  it('开关与立即运行遇 agent_unavailable 时显示中文原因，不透传英文原文', async () => {
    mocks.setEnabled.mockResolvedValue({ ok: false, code: 'agent_unavailable', message: 'custom agent deleted' });
    mocks.runNow.mockResolvedValue({ ok: false, code: 'agent_unavailable', message: 'custom agent deleted' });
    const actions = useScheduledTaskActions(() => task('paused_agent_deleted'));

    await actions.setEnabled(true);
    expect(useNotificationStore().visible.map(item => item.message)).toEqual([
      'scheduledTasks.actionFailed:{"reason":"scheduledTasks.actionError.agentUnavailable"}',
    ]);

    setActivePinia(createPinia());
    const actionsForRun = useScheduledTaskActions(() => task('paused_agent_deleted'));
    await actionsForRun.runNow();
    expect(useNotificationStore().visible.map(item => item.message)).toEqual([
      'scheduledTasks.actionFailed:{"reason":"scheduledTasks.actionError.agentUnavailable"}',
    ]);
  });

  it('本地命令审批与停止成功后刷新快照；失效时给出明确提示，名额满等待继续时提示等待空位', async () => {
    const store = useScheduledTasksStore();
    const actions = useScheduledTaskActions(() => task('awaiting_approval'));

    mocks.controlCommand.mockResolvedValueOnce(true);
    mocks.list.mockResolvedValueOnce({
      tasks: [task('awaiting_approval')],
      settings: { max_concurrent_runs: 1 },
      running_count: 1,
      scheduler_enabled: true,
    });
    expect(await actions.controlCommand('run-1', 'allow_once')).toBe(true);
    expect(mocks.controlCommand).toHaveBeenCalledWith({ task_id: 't1', run_id: 'run-1', action: 'allow_once' });
    expect(store.changeSeq).toBe(1);
    expect(useNotificationStore().visible.map(item => item.message)).toEqual([
      'scheduledTasks.command.allowOnceWaitingSlot',
    ]);

    mocks.controlCommand.mockResolvedValueOnce(false);
    expect(await actions.controlCommand('run-1', 'stop')).toBe(false);
    const lastNotice = useNotificationStore().visible[useNotificationStore().visible.length - 1];
    expect(lastNotice?.message).toBe('scheduledTasks.command.controlStaleStop');
    expect(lastNotice?.type).toBe('warning');
  });

  it('关闭目录触发携带乐观版本更新，遇版本冲突时刷新任务并给出冲突提示', async () => {
    const store = useScheduledTasksStore();
    const actions = useScheduledTaskActions(() => task('scheduled'));

    const updatedTask = { ...task('scheduled'), watch_folder: false, watch_status: 'off' as const, revision: 2 };
    mocks.update.mockResolvedValueOnce({ ok: true, task: updatedTask });
    expect(await actions.setWatchFolder(false)).toEqual(updatedTask);
    expect(mocks.update).toHaveBeenCalledWith({
      task_id: 't1',
      expected_revision: 1,
      watch_folder: false,
    });
    expect(store.taskById('t1')?.revision).toBe(2);

    mocks.update.mockResolvedValueOnce({ ok: false, code: 'revision_conflict', message: 'conflict' });
    expect(await actions.setWatchFolder(true)).toBeNull();
    expect(mocks.list).toHaveBeenCalled();
    const notices = useNotificationStore().visible;
    expect(notices[notices.length - 1]?.message).toBe('scheduledTasks.editor.revisionConflict');
  });
});

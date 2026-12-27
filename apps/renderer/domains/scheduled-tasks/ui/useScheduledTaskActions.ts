import { ref } from 'vue';
import type {
  ScheduledCommandControl,
  ScheduledTask,
  ScheduledTaskMutationResult,
} from '@app/schemas/scheduled-tasks';
import { useNotificationStore } from '@/app/notification';
import { scheduledTasksClient } from '../adapters/scheduledTasksClient';
import { commandSaveFailureText } from '../functions/presentScheduledTask';
import { refreshScheduledTasks } from '../orchestration/refreshScheduledTasks';
import { useScheduledTasksStore } from '../store/scheduledTasksStore';
import { useScheduledTaskLocalization } from './useScheduledTaskLocalization';

/**
 * 列表行与详情共用的任务操作：同一时间只做一件，结果以 App Server 返回的任务为准写回 store，
 * 没做成时提示原因。
 */
export function useScheduledTaskActions(readTask: () => ScheduledTask) {
  const { scheduledTaskMessage } = useScheduledTaskLocalization();
  const store = useScheduledTasksStore();
  const notifications = useNotificationStore();
  const busy = ref(false);

  function showFailure(reason: string): void {
    notifications.show(scheduledTaskMessage('scheduledTasks.actionFailed', { reason }), 'error');
  }

  async function exclusively<Result>(action: () => Promise<Result>): Promise<Result | null> {
    if (busy.value) return null;
    busy.value = true;
    try {
      return await action();
    } catch (error: unknown) {
      console.warn('[scheduled-tasks] 操作失败', error);
      showFailure(String(error));
      return null;
    } finally {
      busy.value = false;
    }
  }

  async function mutate(action: () => Promise<ScheduledTaskMutationResult>): Promise<ScheduledTask | null> {
    const result = await exclusively(action);
    if (!result) return null;
    if (result.ok) {
      store.applyTask(result.task);
      return result.task;
    }
    showFailure(
      result.code === 'agent_unavailable'
        ? scheduledTaskMessage('scheduledTasks.actionError.agentUnavailable')
        : result.message,
    );
    return null;
  }

  async function setEnabled(enabled: boolean): Promise<void> {
    await mutate(() => scheduledTasksClient.setEnabled(readTask().id, enabled));
  }

  /** 单独开启或关闭目录触发：不影响定时计划开关与命令权限，携带版本校验避免覆盖并发修改。 */
  async function setWatchFolder(watchFolder: boolean): Promise<ScheduledTask | null> {
    const current = readTask();
    const result = await exclusively(() => scheduledTasksClient.update({
      task_id: current.id,
      expected_revision: current.revision,
      watch_folder: watchFolder,
    }));
    if (!result) return null;
    if (result.ok) {
      store.applyTask(result.task);
      return result.task;
    }
    if (result.code === 'revision_conflict') {
      void refreshScheduledTasks();
      notifications.show(scheduledTaskMessage('scheduledTasks.editor.revisionConflict'), 'warning');
      return null;
    }
    showFailure(commandSaveFailureText(result, scheduledTaskMessage) ?? result.message);
    return null;
  }

  async function runNow(): Promise<void> {
    const task = await mutate(() => scheduledTasksClient.runNow(readTask().id));
    // 真正开始运行时运行状态已经写在任务上，不再重复弹成功提示；只有进入排队才需要额外告知。
    if (!task || task.state !== 'queued') return;
    notifications.show(scheduledTaskMessage('scheduledTasks.runNow.queued'), 'success');
  }

  /** 控制正在运行或待批准的本地命令运行：允许本次标准权限执行、拒绝或停止。 */
  async function controlCommand(
    runId: string,
    action: ScheduledCommandControl['action'],
  ): Promise<boolean> {
    const taskId = readTask().id;
    const accepted = await exclusively(async () => {
      const ok = await scheduledTasksClient.controlCommand({ task_id: taskId, run_id: runId, action });
      store.noteChanged();
      await refreshScheduledTasks();
      return ok;
    });
    if (accepted === null) return false;
    if (!accepted) {
      notifications.show(
        scheduledTaskMessage(
          action === 'stop'
            ? 'scheduledTasks.command.controlStaleStop'
            : 'scheduledTasks.command.controlStaleApproval',
        ),
        'warning',
      );
      return false;
    }
    if (action === 'allow_once' && store.taskById(taskId)?.state === 'awaiting_approval') {
      notifications.show(scheduledTaskMessage('scheduledTasks.command.allowOnceWaitingSlot'), 'info');
    }
    return true;
  }

  /** 返回是否已删除；任务已经不在了也算。 */
  async function deleteTask(stopRunning: boolean): Promise<boolean> {
    const taskId = readTask().id;
    const result = await exclusively(() => scheduledTasksClient.delete({ task_id: taskId, stop_running: stopRunning }));
    if (!result) return false;
    if (!result.ok && result.code !== 'task_not_found') {
      showFailure(result.message);
      return false;
    }
    store.removeTask(taskId);
    return true;
  }

  return { busy, setEnabled, setWatchFolder, runNow, controlCommand, deleteTask };
}

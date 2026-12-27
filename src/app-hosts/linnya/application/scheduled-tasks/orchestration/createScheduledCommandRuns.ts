import { OwnedCommandCleanupError } from 'src/domains/commands';
import type { ScheduledCommand, ScheduledCommandResult } from '@app/schemas/scheduled-tasks';
import type {
  ScheduledExecutionFact,
  ScheduledTaskPorts,
} from '../definitions/scheduledTaskRuntime';
import type { ScheduledTaskRecord } from '../definitions/scheduledTaskStore';

interface CommandRun {
  readonly controller: AbortController;
  readonly done: Promise<void>;
  result?: ScheduledCommandResult;
  approval?: {
    command: ScheduledCommand;
    permission: ScheduledTaskRecord['permission_level'];
    settle: (approved: boolean) => void;
  };
}

/** 只保留本进程接管的命令。退出后丢失的进程不重放，交给调度器的中断恢复流程。 */
export function createScheduledCommandRuns(ports: ScheduledTaskPorts, changed: () => void) {
  const runs = new Map<string, CommandRun>();

  async function execute(
    task: ScheduledTaskRecord,
    command: ScheduledCommand,
    runId: string,
    signal: AbortSignal
  ): Promise<ScheduledCommandResult> {
    if (!ports.command) return { kind: 'launch_failed' };
    try {
      return await ports.command.execute({
        requestApproval: permission =>
          new Promise<boolean>(resolve => {
            const run = runs.get(runId);
            // 删除时可以保留已经启动的进程，但已删除的任务不能留下无法再处理的审批。
            if (!run || signal.aborted || ports.store.read(task.id)?.deleted_at !== null) {
              resolve(false);
              return;
            }
            run.approval = {
              command,
              permission,
              settle(approved) {
                run.approval = undefined;
                resolve(approved);
              },
            };
            changed();
          }),
        projectId: task.project_id,
        taskId: task.id,
        runId,
        command,
        permission: task.permission_level,
        signal,
      });
    } catch (error) {
      if (error instanceof OwnedCommandCleanupError) {
        ports.logError('Scheduled command cleanup failed (' + runId + ')', error);
        return { kind: 'cleanup_failed', ...error.facts };
      }
      if (signal.aborted) return { kind: 'interrupted' };
      ports.logError('Scheduled command failed to start (' + runId + ')', error);
      return { kind: 'launch_failed' };
    }
  }

  return {
    start(task: ScheduledTaskRecord, command: ScheduledCommand, id: string): void {
      const controller = new AbortController();
      // 只把启动放在调度串行区，进程退出后唤醒原来的队列。否则删除项目也只能等命令自行退出。
      const done = Promise.resolve()
        .then(() => execute(task, command, id, controller.signal))
        .then(result => {
          run.result = result;
          changed();
        });
      const run: CommandRun = { controller, done };
      runs.set(id, run);
    },
    fact(id: string): ScheduledExecutionFact | undefined {
      const run = runs.get(id);
      if (!run) return undefined;
      if (run.approval)
        return { state: 'awaiting_approval', runId: id, pendingCommand: run.approval.command };
      const result = run.result;
      if (!result) return { state: 'running', runId: id };
      if (result.kind === 'interrupted') return { state: 'interrupted', runId: id };
      return {
        state: result.kind === 'exited' && result.exit_code === 0 ? 'completed' : 'failed',
        runId: id,
      };
    },
    approval(id: string) {
      return runs.get(id)?.approval;
    },
    async stop(id: string): Promise<boolean> {
      const run = runs.get(id);
      if (!run || run.result) return false;
      run.controller.abort();
      run.approval?.settle(false);
      await run.done;
      return true;
    },
    release(id: string): ScheduledCommandResult | undefined {
      const result = runs.get(id)?.result;
      runs.delete(id);
      return result;
    },
  };
}

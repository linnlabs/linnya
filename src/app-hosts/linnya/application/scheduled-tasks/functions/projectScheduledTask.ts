import type { ScheduledTask, ScheduledTaskRun, ScheduledTaskState } from '@app/schemas/scheduled-tasks';
import type { TaskWatchSnapshot } from '../definitions/folderWatch';
import type { ScheduledExecutionFact, ScheduledTaskPorts } from '../definitions/scheduledTaskRuntime';
import type { ScheduledRunRecord, ScheduledTaskRecord } from '../definitions/scheduledTaskStore';
import { projectTaskWatchFields } from './folderWatchRules';
import { nextScheduledTime, type ScheduleTimeZone } from './scheduleTime';
import { isTaskAgentAvailable, resolveScheduledTaskModel } from './scheduledAgent';

export function projectScheduledRun(run: ScheduledRunRecord, fact: ScheduledExecutionFact | undefined, totalTokens: number | null): ScheduledTaskRun {
  return {
    id: run.id, task_id: run.task_id, planned_at: run.planned_at, trigger: run.trigger,
    ...(run.planned_local === null ? {} : { planned_local: run.planned_local }),
    ...(run.time_zone === null ? {} : { time_zone: run.time_zone }),
    ...(run.permission_raised_from === null ? {} : { permission_raised_from: run.permission_raised_from }),
    status: run.status === 'admitted' ? fact?.state === 'awaiting_approval' ? 'awaiting_approval' : 'running' : run.status,
    reason: run.reason, skipped_count: run.skipped_count, started_at: run.started_at, ended_at: run.ended_at,
    conversation_id: run.conversation_id, run_id: run.run_id, permission_level: run.permission_level,
    model_config_id: run.model_config_id, total_tokens: totalTokens,
    ...(fact?.pendingCommand && { pending_command: fact.pendingCommand }),
    ...(run.deliveries && { deliveries: run.deliveries }),
    ...(run.command_result && { command_result: run.command_result }),
    unread: run.status === 'completed' && run.conversation_id !== null && run.viewed_at === null,
  };
}

function taskState(
  task: ScheduledTaskRecord,
  active: ScheduledRunRecord | undefined,
  fact: ScheduledExecutionFact | undefined,
  agentUnavailable: boolean,
): ScheduledTaskState {
  if (active?.status === 'admitted') return fact?.state === 'awaiting_approval' ? 'awaiting_approval' : 'running';
  if (active?.status === 'queued') return 'queued';
  if (task.enabled) return agentUnavailable ? 'paused_agent_deleted' : 'scheduled';
  if (task.paused_reason === 'one_shot_done') return 'finished';
  if (task.awaiting_user_enable) return 'awaiting_enable';
  if (task.paused_reason === 'failures') return 'paused_after_failures';
  if (task.paused_reason === 'unviewed') return 'paused_unviewed';
  return 'paused';
}

export function projectScheduledTask(
  ports: ScheduledTaskPorts,
  task: ScheduledTaskRecord,
  pending: readonly ScheduledRunRecord[],
  facts: ReadonlyMap<string, ScheduledExecutionFact>,
  calendar: { now: number; clockAnomalous: boolean; timezone: ScheduleTimeZone },
  watchSnapshot?: TaskWatchSnapshot,
): ScheduledTask {
  const active = pending.find(run => run.task_id === task.id);
  const hasQueuedFolderRun = pending.some(
    run => run.task_id === task.id && run.status === 'queued' && run.trigger === 'folder_change',
  );
  const lastRun = ports.store.readRuns(task.id, 1)[0];
  const { run_count, unread_count } = ports.store.runFacts(task.id);
  const { id, project_id, name, prompt, agent, model_config_id, schedule, missed_policy, permission_level,
    consecutive_failures, revision, created_at, updated_at } = task;
  const agentUnavailable = !isTaskAgentAvailable(ports, agent);
  const model = task.command ? null : resolveScheduledTaskModel(ports, task);
  let next = task.enabled && !agentUnavailable && !calendar.clockAnomalous
    ? nextScheduledTime(task.clock, calendar.now, calendar.timezone.name) : null;
  while (next !== null && (ports.store.readRunAt(id, next) || ports.store.hasLocalOccurrence(id, calendar.timezone.localMinute(next)))) {
    next = nextScheduledTime(task.clock, next, calendar.timezone.name);
  }
  return {
    id, project_id, name, prompt, agent, model_config_id, schedule, missed_policy, permission_level,
    consecutive_failures, revision, created_at, updated_at, run_count, unread_count,
    ...(task.command && { command: task.command }),
    ...projectTaskWatchFields(task, watchSnapshot, hasQueuedFolderRun),
    enabled: task.enabled,
    state: taskState(task, active, active && facts.get(active.id), agentUnavailable),
    model_unavailable: !task.command && (model === null || !ports.modelAvailable(model)),
    agent_unavailable: agentUnavailable,
    next_run_at: next,
    last_run: lastRun ? projectScheduledRun(lastRun, facts.get(lastRun.id), task.command ? null : ports.usage(lastRun)) : null,
    storage_bytes: task.command ? null : ports.storage(task.id),
    source: task.created_by_kind === 'agent' && task.created_conversation_id && task.created_run_id
      ? { kind: 'agent', conversation_id: task.created_conversation_id,
          conversation_title: ports.store.conversationTitle(task.created_conversation_id), run_id: task.created_run_id }
      : { kind: 'user' },
  };
}

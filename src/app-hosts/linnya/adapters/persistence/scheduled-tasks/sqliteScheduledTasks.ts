import { createWorkspaceWriteTransaction } from '../../../../../infra/sqlite/workspaceWriteTransaction';
import type Database from 'better-sqlite3';
import { DataEntryDeliverySchema, type CommandPermissionLevel } from '@app/schemas';
import { ScheduledCommandSchema, ScheduledCommandResultSchema, ScheduledTaskScheduleSchema, type ScheduledTaskSchedule } from '@app/schemas/scheduled-tasks';
import { customAgentDefinitionId, parseCustomAgentDefinitionId } from 'src/app-hosts/linnya/agent-registry/userAgentIdentity';
import type { ScheduledTaskRecord, ScheduledRunRecord, ScheduledTaskStore, TaskChangeActor } from 'src/app-hosts/linnya/application/scheduled-tasks/definitions/scheduledTaskStore';

interface TaskRow extends Omit<ScheduledTaskRecord, 'schedule' | 'enabled' | 'awaiting_user_enable' | 'watch_folder' | 'clock' | 'command' | 'agent'> {
  command_json: string | null;
  schedule_json: string;
  cron_expr: string | null;
  one_shot_at: string | null;
  enabled: 0 | 1;
  agent: 'default' | 'research';
  custom_agent_id: string | null;
  awaiting_user_enable: 0 | 1;
  watch_folder: 0 | 1;
}

interface RunRow extends Omit<ScheduledRunRecord, 'command_result' | 'deliveries'> {
  deliveries_json: string | null;
  command_result_json: string | null;
}

function toRunRecord({ command_result_json, deliveries_json, ...row }: RunRow): ScheduledRunRecord {
  return {
    ...row,
    ...(deliveries_json !== null && { deliveries: DataEntryDeliverySchema.array().parse(JSON.parse(deliveries_json)) }),
    ...(command_result_json !== null && { command_result: ScheduledCommandResultSchema.parse(JSON.parse(command_result_json)) }),
  };
}

function toTaskRecord({ schedule_json, cron_expr, one_shot_at, enabled, awaiting_user_enable, watch_folder, command_json, custom_agent_id, ...fields }: TaskRow): ScheduledTaskRecord {
  const schedule: ScheduledTaskSchedule = ScheduledTaskScheduleSchema.parse(JSON.parse(schedule_json));
  const agent = custom_agent_id === null ? fields.agent : customAgentDefinitionId(custom_agent_id);
  const row = { ...fields, agent, schedule, enabled: enabled === 1, awaiting_user_enable: awaiting_user_enable === 1,
    watch_folder: watch_folder === 1,
    ...(command_json !== null && { command: ScheduledCommandSchema.parse(JSON.parse(command_json)) }) };
  if (cron_expr !== null) return { ...row, clock: { cron: cron_expr, localDateTime: null } };
  if (one_shot_at === null) throw new Error(`Missing schedule for task ${row.id}`);
  return { ...row, clock: { cron: null, localDateTime: one_shot_at } };
}

/** 任务的写入、补跑高水位和运行快照由同一个 SQLite owner 提交。 */
export function createSqliteScheduledTasks(db: Database.Database): ScheduledTaskStore {
  return {
    transaction<T>(work: () => T): T { return createWorkspaceWriteTransaction(db, work)(); },
    list(projectId?: string): ScheduledTaskRecord[] {
      if (projectId === undefined) {
        return db.prepare<[], TaskRow>('SELECT * FROM scheduled_tasks WHERE deleted_at IS NULL').all().map(toTaskRecord);
      }
      return db.prepare<[string], TaskRow>('SELECT * FROM scheduled_tasks WHERE project_id = ? AND deleted_at IS NULL')
        .all(projectId).map(toTaskRecord);
    },
    read(id: string): ScheduledTaskRecord | undefined {
      const row = db.prepare<[string], TaskRow>('SELECT * FROM scheduled_tasks WHERE id = ?').get(id);
      return row && toTaskRecord(row);
    },
    write(task: ScheduledTaskRecord): void {
      // 老表的 agent 列有 CHECK(agent IN ('default', 'research')) 约束，重建表又会级联删除运行历史。
      // 只有这一层知道存储方式：用户 Agent 存成 agent='default' + custom_agent_id=<编号>，读出时还原。
      const customAgentId = parseCustomAgentDefinitionId(task.agent) ?? null;
      const storedAgent = customAgentId === null ? task.agent : 'default';
      db.prepare(`INSERT INTO scheduled_tasks (
          id, project_id, name, prompt, command_json, agent, custom_agent_id, model_config_id, schedule_kind, cron_expr, one_shot_at,
          schedule_json, missed_policy, permission_level, enabled, paused_reason, awaiting_user_enable, consecutive_failures,
          last_viewed_at, unviewed_since_at, checked_through_at, checked_timezone, checked_timezone_offset, latest_checked_at,
          schedule_generation, created_by_kind, created_conversation_id,
          created_run_id, updated_run_id, created_at, updated_at, revision, deleted_at, watch_folder
        ) VALUES (
          @id, @project_id, @name, @prompt, @command_json, @agent, @custom_agent_id, @model_config_id, @schedule_kind, @cron_expr, @one_shot_at,
          @schedule_json, @missed_policy, @permission_level, @enabled, @paused_reason, @awaiting_user_enable, @consecutive_failures,
          @last_viewed_at, @unviewed_since_at, @checked_through_at, @checked_timezone, @checked_timezone_offset, @latest_checked_at,
          @schedule_generation, @created_by_kind, @created_conversation_id,
          @created_run_id, @updated_run_id, @created_at, @updated_at, @revision, @deleted_at, @watch_folder
        ) ON CONFLICT(id) DO UPDATE SET
          name = excluded.name, prompt = excluded.prompt, command_json = excluded.command_json, agent = excluded.agent,
          custom_agent_id = excluded.custom_agent_id,
          model_config_id = excluded.model_config_id, schedule_kind = excluded.schedule_kind,
          cron_expr = excluded.cron_expr, one_shot_at = excluded.one_shot_at, schedule_json = excluded.schedule_json,
          missed_policy = excluded.missed_policy, permission_level = excluded.permission_level,
          enabled = excluded.enabled, paused_reason = excluded.paused_reason, awaiting_user_enable = excluded.awaiting_user_enable,
          consecutive_failures = excluded.consecutive_failures,
          last_viewed_at = excluded.last_viewed_at, unviewed_since_at = excluded.unviewed_since_at,
          checked_through_at = excluded.checked_through_at,
          checked_timezone = excluded.checked_timezone, checked_timezone_offset = excluded.checked_timezone_offset,
          latest_checked_at = MAX(scheduled_tasks.latest_checked_at, excluded.latest_checked_at),
          schedule_generation = excluded.schedule_generation, updated_run_id = excluded.updated_run_id,
          updated_at = excluded.updated_at, revision = excluded.revision, deleted_at = excluded.deleted_at,
          watch_folder = excluded.watch_folder`)
        .run({ ...task, agent: storedAgent, custom_agent_id: customAgentId, schedule_kind: task.schedule.kind, cron_expr: task.clock.cron, one_shot_at: task.clock.localDateTime,
          command_json: task.command ? JSON.stringify(task.command) : null,
          schedule_json: JSON.stringify(task.schedule), enabled: Number(task.enabled),
          awaiting_user_enable: Number(task.awaiting_user_enable), watch_folder: Number(task.watch_folder) });
    },
    writeCheck(taskId, through, timezone, offset): void {
      db.prepare(`UPDATE scheduled_tasks SET checked_through_at = ?, checked_timezone = ?, checked_timezone_offset = ?,
        latest_checked_at = MAX(latest_checked_at, ?) WHERE id = ?`)
        .run(through, timezone, offset, through, taskId);
    },
    latestClockEvidence(): number | null {
      return db.prepare<[], { latest: number | null }>(`SELECT MAX(timestamp) AS latest FROM (
        SELECT MAX(MAX(latest_checked_at, updated_at, COALESCE(last_viewed_at, 0))) AS timestamp FROM scheduled_tasks
        UNION ALL
        SELECT MAX(MAX(COALESCE(started_at, 0), COALESCE(ended_at, 0), COALESCE(viewed_at, 0))) FROM scheduled_task_runs
      )`).get()?.latest ?? null;
    },
    recordChange(task: ScheduledTaskRecord, actor: TaskChangeActor, action: 'created' | 'updated'): void {
      db.prepare(`UPDATE scheduled_tasks SET changes_json = json_insert(changes_json, '$[#]', json(?)) WHERE id = ?`)
        .run(JSON.stringify({ ...actor, action, name: task.name }), task.id);
    },
    listChanges(conversation: string, rootRunIds: readonly string[]): Array<{
      task_id: string; task_name: string; action: 'created' | 'updated'; permission: CommandPermissionLevel;
    }> {
      return db.prepare<[string, string], { task_id: string; task_name: string; action: 'created' | 'updated'; permission: CommandPermissionLevel }>(`
        WITH matching AS (
          SELECT t.id AS task_id, json_extract(c.value, '$.name') AS task_name,
            json_extract(c.value, '$.action') AS action, json_extract(c.value, '$.permission') AS permission,
            ROW_NUMBER() OVER(PARTITION BY t.id ORDER BY c.key DESC) AS most_recent,
            MIN(json_extract(c.value, '$.action')) OVER(PARTITION BY t.id) AS combined_action
          FROM scheduled_tasks t JOIN conversations source ON source.project_id = t.project_id,
            json_each(t.changes_json) c
          WHERE source.conversation_id = ? AND json_extract(c.value, '$.conversationId') = source.conversation_id
            AND json_extract(c.value, '$.rootRunId') IN (SELECT value FROM json_each(?))
        )
        SELECT task_id, task_name, combined_action AS action, permission FROM matching WHERE most_recent = 1 ORDER BY task_id
      `).all(conversation, JSON.stringify(rootRunIds));
    },
    conversationTitle(id: string): string | null {
      return db.prepare<[string], { title: string }>('SELECT title FROM conversations WHERE conversation_id = ?').get(id)?.title ?? null;
    },
    writeRun(run: ScheduledRunRecord): boolean {
      return db.prepare(`INSERT INTO scheduled_task_runs (
          id, task_id, planned_at, planned_local, time_zone, trigger, status, reason, skipped_count, conversation_id, run_id,
          permission_level, permission_raised_from, model_config_id, schedule_generation, started_at, ended_at, unread_since_at, viewed_at, approval_notified_at, approval_pending, command_result_json
        ) VALUES (
          @id, @task_id, @planned_at, @planned_local, @time_zone, @trigger, @status, @reason, @skipped_count, @conversation_id, @run_id,
          @permission_level, @permission_raised_from, @model_config_id, @schedule_generation, @started_at, @ended_at, @unread_since_at, @viewed_at, @approval_notified_at, @approval_pending, @command_result_json
        ) ON CONFLICT(task_id, planned_at) DO UPDATE SET
          trigger = excluded.trigger, status = excluded.status, reason = excluded.reason,
          skipped_count = excluded.skipped_count, conversation_id = excluded.conversation_id, run_id = excluded.run_id,
          permission_level = excluded.permission_level, permission_raised_from = excluded.permission_raised_from,
          model_config_id = excluded.model_config_id,
          schedule_generation = excluded.schedule_generation, started_at = excluded.started_at,
          ended_at = excluded.ended_at, unread_since_at = excluded.unread_since_at,
          viewed_at = excluded.viewed_at, approval_notified_at = excluded.approval_notified_at, approval_pending = excluded.approval_pending,
          command_result_json = excluded.command_result_json
        WHERE scheduled_task_runs.id = excluded.id
        ON CONFLICT DO NOTHING`).run({ ...run,
          command_result_json: run.command_result ? JSON.stringify(run.command_result) : null }).changes > 0;
    },
    claimRun(run): boolean {
      return db.prepare(`UPDATE scheduled_task_runs SET status = 'admitted', started_at = @started_at,
        permission_level = @permission_level, model_config_id = @model_config_id
        WHERE id = @id AND status = 'queued' AND NOT EXISTS (
          SELECT 1 FROM scheduled_task_runs WHERE task_id = @task_id AND status = 'admitted'
        )`).run(run).changes === 1;
    },
    readRuns(taskId: string, limit: number, before?: number): ScheduledRunRecord[] {
      return db.prepare<[string, number, number], RunRow>(`SELECT * FROM scheduled_task_runs
        WHERE task_id = ? AND planned_at < ? ORDER BY planned_at DESC LIMIT ?`).all(taskId, before ?? Number.MAX_SAFE_INTEGER, limit).map(toRunRecord);
    },
    pendingRuns(): ScheduledRunRecord[] {
      // 派发优先级固定为：手动 > 定时/补跑 > 目录变化，保证额外目录触发不抢占已有手动或到点运行。
      return db.prepare<[], RunRow>(`SELECT * FROM scheduled_task_runs WHERE status IN ('queued', 'admitted')
        ORDER BY CASE trigger WHEN 'manual' THEN 0 WHEN 'folder_change' THEN 2 ELSE 1 END,
          CASE WHEN trigger = 'manual' THEN -planned_at ELSE planned_at END, id`).all().map(toRunRecord);
    },
    readRunAt(taskId: string, plannedAt: number): ScheduledRunRecord | undefined {
      const row = db.prepare<[string, number], RunRow>('SELECT * FROM scheduled_task_runs WHERE task_id = ? AND planned_at = ?')
        .get(taskId, plannedAt);
      return row && toRunRecord(row);
    },
    hasLocalOccurrence(taskId, plannedLocal): boolean {
      return db.prepare('SELECT 1 FROM scheduled_task_runs WHERE task_id = ? AND planned_local = ?').get(taskId, plannedLocal) !== undefined;
    },
    hasConsumedOneShot(taskId, generation): boolean {
      return db.prepare(`SELECT 1 FROM scheduled_task_runs WHERE task_id = ? AND schedule_generation = ? AND
        (status = 'completed' OR (trigger NOT IN ('manual', 'folder_change') AND status = 'skipped' AND reason IS NOT NULL)) LIMIT 1`)
        .get(taskId, generation) !== undefined;
    },
    readRunForConversation(conversationId: string): ScheduledRunRecord | undefined {
      const row = db.prepare<[string], RunRow>('SELECT * FROM scheduled_task_runs WHERE conversation_id = ?').get(conversationId);
      return row && toRunRecord(row);
    },
    lastFolderRunAt(taskId: string): number | null {
      return db.prepare<[string], { latest: number | null }>(`SELECT MAX(COALESCE(started_at, planned_at)) AS latest
        FROM scheduled_task_runs WHERE task_id = ? AND trigger = 'folder_change'
          AND status IN ('admitted', 'completed', 'failed', 'interrupted')`).get(taskId)?.latest ?? null;
    },
    runFacts(taskId: string): { run_count: number; unread_count: number } {
      const facts = db.prepare<[{ taskId: string }], { run_count: number; unread_count: number }>(`
        SELECT COUNT(*) AS run_count,
          (SELECT COUNT(*) FROM scheduled_task_runs WHERE task_id = @taskId
            AND status = 'completed' AND conversation_id IS NOT NULL AND viewed_at IS NULL) AS unread_count
        FROM scheduled_task_runs WHERE task_id = @taskId`).get({ taskId });
      if (!facts) throw new Error(`Missing aggregate for scheduled task ${taskId}`);
      return facts;
    },
    firstUnreadAt(taskId): number | null {
      return db.prepare<[string], { since: number | null }>(`SELECT MIN(unread_since_at) AS since FROM scheduled_task_runs
        WHERE task_id = ? AND status = 'completed' AND conversation_id IS NOT NULL AND viewed_at IS NULL
      `).get(taskId)?.since ?? null;
    },
    clampFutureClockMarks(now): boolean {
      const runs = db.prepare(`UPDATE scheduled_task_runs SET unread_since_at = ? WHERE unread_since_at > ?`).run(now, now).changes;
      const tasks = db.prepare(`UPDATE scheduled_tasks SET
          last_viewed_at = CASE WHEN last_viewed_at > @now THEN @now ELSE last_viewed_at END,
          unviewed_since_at = MIN(unviewed_since_at, @now)
        WHERE last_viewed_at > @now OR unviewed_since_at > @now`).run({ now }).changes;
      return runs + tasks > 0;
    },
    anchorUnreadCompletions(now): boolean {
      return db.prepare(`UPDATE scheduled_task_runs SET unread_since_at = ? WHERE status = 'completed'
        AND conversation_id IS NOT NULL AND viewed_at IS NULL AND unread_since_at IS NULL`).run(now).changes > 0;
    },
    clearHistory(taskId: string): void {
      db.prepare(`DELETE FROM scheduled_task_runs WHERE task_id = ? AND status != 'admitted'`).run(taskId);
    },
    removeRun(id: string): void {
      db.prepare('DELETE FROM scheduled_task_runs WHERE id = ?').run(id);
    },
  };
}

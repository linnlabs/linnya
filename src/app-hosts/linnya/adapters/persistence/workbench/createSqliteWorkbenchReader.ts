import { z } from 'zod';
import type Database from 'better-sqlite3';
import { RUN_EXTERNAL_SENDER_METADATA_KEY } from 'src/domains/action-ledger';
import type { ActivityWindow, WorkbenchExecutingCall, WorkbenchProjectFacts, WorkbenchRunFacts } from '../../../application/workbench';
import { previousMetrics, readActivityMetrics, readActivityTails } from './readActivityExecutions';

interface RunFactsRow {
  readonly id: string;
  readonly agentId: string | null;
  readonly external: 0 | 1;
  readonly scheduled: 0 | 1;
  readonly errorCode: string | null;
  readonly awaitingUser: string | null;
}

interface ExecutingCallRow {
  readonly runId: string;
  readonly savedAt: number;
  readonly call: string;
}

const ToolCallSchema = z.object({
  id: z.string().min(1),
  function: z.object({ name: z.string().min(1), arguments: z.string() }),
});

function parseJson(text: string): unknown {
  return JSON.parse(text);
}

/**
 * 工作台要的项目、运行与对话事实。全部按一批身份查询，项目或对话再多也是固定几条语句。
 * 汇总的当前运行归 conversation activity 端口，工作记录还需要以往每次执行的结算事实。
 */
export function createSqliteWorkbenchReader(db: Database.Database) {
  return {
    previousMetrics: (query: ActivityWindow) => previousMetrics(db, query),
    readActivityMetrics: (query: ActivityWindow) => readActivityMetrics(db, query),
    readActivityTails: (query: ActivityWindow) => readActivityTails(db, query),

    listProjects(): WorkbenchProjectFacts[] {
      return db.prepare<[], WorkbenchProjectFacts>(`
        SELECT project.id, project.name, MAX(
          project.updated_at,
          COALESCE(conversation.at, 0),
          COALESCE(node.at, 0)
        ) AS lastActiveAt
        FROM projects project
        LEFT JOIN (SELECT project_id, MAX(last_event_at) AS at FROM conversations GROUP BY project_id) conversation
          ON conversation.project_id = project.id
        LEFT JOIN (SELECT project_id, MAX(updated_at) AS at FROM workspace_nodes WHERE deleted_at IS NULL GROUP BY project_id) node
          ON node.project_id = project.id
        WHERE project.deleted_at IS NULL
      `).all();
    },

    listProjectIdsWithDocuments(nodeType: string): string[] {
      return db.prepare<[string], string>(
        'SELECT DISTINCT project_id FROM workspace_nodes WHERE type = ? AND deleted_at IS NULL AND project_id IS NOT NULL',
      ).pluck().all(nodeType);
    },

    readRunFacts(runIds: readonly string[]): Map<string, WorkbenchRunFacts> {
      const rows = db.prepare<[string], RunFactsRow>(`
        SELECT runs.id, runs.agent_spec_id AS agentId,
          json_extract(runs.metadata_json, '$.${RUN_EXTERNAL_SENDER_METADATA_KEY}') IS NOT NULL AS external,
          EXISTS (SELECT 1 FROM scheduled_task_runs task
            WHERE task.conversation_id = runs.conversation_id AND task.run_id = runs.id) AS scheduled,
          json_extract(runs.error_json, '$.errorCode') AS errorCode,
          json_extract(runs.metadata_json, '$.awaitingUser') AS awaitingUser
        FROM runs WHERE runs.id IN (SELECT value FROM json_each(?))
      `).all(JSON.stringify(runIds));
      return new Map(rows.map(row => [row.id, {
        agentId: row.agentId,
        external: row.external === 1,
        scheduled: row.scheduled === 1,
        errorCode: row.errorCode,
        awaitingUser: row.awaitingUser === null ? null : parseJson(row.awaitingUser),
      }]));
    },

    readConversationTitles(conversationIds: readonly string[]): Map<string, string> {
      const rows = db.prepare<[string], { id: string; title: string }>(
        'SELECT conversation_id AS id, title FROM conversations WHERE conversation_id IN (SELECT value FROM json_each(?))',
      ).all(JSON.stringify(conversationIds));
      return new Map(rows.map(row => [row.id, row.title]));
    },

    /**
     * 断点里登记为正在执行的工具调用，按开始顺序。执行器在调用开始前落 executing、结算后移除，
     * 所以做完的不会出现在这里；checkpoint 表的 conversation_id 列存的是运行编号。
     */
    readExecutingCalls(runIds: readonly string[]): Map<string, WorkbenchExecutingCall[]> {
      const rows = db.prepare<[string], ExecutingCallRow>(`
        SELECT point.conversation_id AS runId, point.saved_at AS savedAt, call.value AS call
        FROM engine_checkpoints point
        JOIN json_each(point.state_json, '$.local.executingToolCallIds') executing
        JOIN json_each(point.state_json, '$.local.pendingToolCalls') call
          ON json_extract(call.value, '$.id') = executing.value
        WHERE point.conversation_id IN (SELECT value FROM json_each(?)) AND point.has_pending_tool_calls = 1
        ORDER BY point.conversation_id, executing.key
      `).all(JSON.stringify(runIds));
      const calls = new Map<string, WorkbenchExecutingCall[]>();
      for (const row of rows) {
        const call = ToolCallSchema.parse(JSON.parse(row.call));
        const entry = { toolCallId: call.id, toolName: call.function.name, argumentsJson: call.function.arguments, startedAt: row.savedAt };
        calls.set(row.runId, [...(calls.get(row.runId) ?? []), entry]);
      }
      return calls;
    },
  };
}

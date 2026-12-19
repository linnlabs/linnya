import { readRunFinalAnswer } from '../event-store/ui-projection/sqliteUiMessagesReader';
import type Database from 'better-sqlite3';
import { z } from 'zod';
import type { ConversationActivityPorts } from '../../../application/conversation-activity';
import { createConversationActivityPorts } from '../run-registry';
import { hasUserDecisionSince } from '../conversation-decisions';
import { selectCommandApprovalRunScope } from '../../../application/conversation-control';
import {
  continuationBlock,
  isInterrupted,
  occupiesSlot,
  stoppedAt,
  waitingFor,
} from '../../../application/conversation-delegation/functions/dispatchPolicy';
import type { ForegroundFact } from '../../../application/conversation-delegation/definitions/dispatch';

const fact = z.object({
  id: z.string(),
  status: z.enum([
    'pending',
    'running',
    'awaiting_user',
    'paused',
    'completed',
    'failed',
    'cancelled',
  ]),
  updated: z.number(),
  paused: z.number().nullable(),
  reason: z.string().nullable(),
  cancelReason: z.string().nullable(),
  interaction: z.string().nullable(),
  unanswered: z.number(),
  errorCode: z.string().nullable(),
  errorMessage: z.string().nullable(),
  denied: z.number(),
  userInput: z.number(),
});
const foreground = `conversation_id=? AND parent_run_id IS NULL AND json_extract(metadata_json,'$.lane')='foreground'`;
/** 执行中优先于终态。 */
const newestFirst = `ORDER BY status IN ('pending','running','paused','awaiting_user') DESC,
  COALESCE(updated_ts,start_ts) DESC, start_ts DESC, rowid DESC`;
// 同步子任务的命令也属于这一轮。按父运行展开，再按运行编号读事件，避免按类型遍历整个工作区的工具输出。
const facts = `SELECT id, status, COALESCE(updated_ts,start_ts) AS updated, paused_ts AS paused,
  json_extract(metadata_json,'$.cancel.reason') AS cancelReason,
  pause_reason AS reason, json_extract(metadata_json,'$.awaitingUser.interaction.interactionId') AS interaction,
  COALESCE(json_extract(metadata_json,'$.awaitingUser.interaction.status')='pending',0) AS unanswered,
  json_extract(error_json,'$.errorCode') AS errorCode, json_extract(error_json,'$.message') AS errorMessage,
  EXISTS(WITH RECURSIVE scope(id, conversation_id) AS (
    SELECT runs.id, runs.conversation_id UNION ALL
    SELECT child.id, child.conversation_id FROM runs child JOIN scope parent
      ON child.parent_run_id=parent.id AND child.conversation_id=parent.conversation_id
  ) SELECT 1 FROM scope JOIN events INDEXED BY idx_events_run_id ON events.run_id=scope.id
    WHERE type='tool_output'
    AND json_extract(payload,'$.tool_name') IN ('shell','process')
    AND json_extract(payload,'$.data.status')='rejected'
    AND json_extract(payload,'$.data.code') IN ('permission_denied','approval_denied')) AS denied,
  EXISTS(SELECT 1 FROM events WHERE run_id=runs.id AND type='user_input') AS userInput
  FROM runs`;

/** 名额判断与占用在同一个写事务内，不跨 await 读取活动投影。 */
export function createDelegationRunFacts(
  db: Database.Database,
  approvals: ConversationActivityPorts['approvals'],
  settling: (runId: string) => boolean
) {
  function recent(conversationId: string): ForegroundFact[] {
    // 先定下是哪两轮再读它们的工具结果。反过来写会把整段对话的历史输出都扫一遍，
    // 而名额判断会在每次运行变化时对每段被派对话调用这里。
    return fact.array().parse(
      db
        .prepare(
          `${facts} WHERE id IN (SELECT id FROM runs WHERE ${foreground} ${newestFirst} LIMIT 2) ${newestFirst}`
        )
        .all(conversationId)
    );
  }
  function exact(conversationId: string, runId: string) {
    return fact.optional().parse(db.prepare(`${facts} WHERE ${foreground} AND id=?`).get(conversationId, runId));
  }
  function waiting(conversationId: string, run: ForegroundFact) {
    // 子任务单独等审批时，前台根仍可能在执行另一项工作。只有根的审批才释放名额并唤醒。
    return (
      approvals
        .readControlPending(conversationId)
        ?.filter(item => item.status === 'awaiting_reply' && item.agent_run_id === run.id) ?? []
    );
  }
  /**
   * 这一轮停下之后，用户有没有在主控对话里再表态：发消息、答主控的提问，或答主控自己提的决策卡。
   * 只在判断能否续派时查一次，不放进上面每次运行变化都要读的事实里。
   */
  function userSpokeToLead(conversationId: string, run: ForegroundFact): boolean {
    const lead = db
      .prepare<[string], { id: string | null }>(
        'SELECT lead_conversation_id AS id FROM conversation_delegations WHERE conversation_id=?'
      )
      .get(conversationId)?.id;
    if (!lead) return false;
    const since = stoppedAt(run);
    const spoke = db
      .prepare(
        `SELECT 1 FROM events INDEXED BY idx_events_type_ts JOIN runs ON runs.id=events.run_id
        WHERE events.type='user_input' AND events.ts>? AND runs.conversation_id=? LIMIT 1`
      )
      .get(since, lead);
    if (spoke || hasUserDecisionSince(db, lead, since)) return true;
    return !!db
      .prepare(
        `SELECT 1 FROM runs JOIN events INDEXED BY idx_events_run_id ON events.run_id=runs.id
        WHERE runs.conversation_id=? AND COALESCE(runs.updated_ts,runs.start_ts)>?
          AND events.type='tool_output' AND events.ts>?
          AND json_extract(events.payload,'$.metadata.interaction.status')='submitted' LIMIT 1`
      )
      .get(lead, since, since);
  }
  /** 这一轮停下后，主控为什么不能接着派；已有更新的一轮时由那一轮决定。 */
  function leadBlock(conversationId: string, run: ForegroundFact) {
    const runs = recent(conversationId);
    if (runs[0]?.id !== run.id) return null;
    return continuationBlock(runs, {
      waitingApproval: false,
      userAnswered: false,
      userSpoke: userSpokeToLead(conversationId, run),
    });
  }
  function isSettling(run: ForegroundFact) {
    return run.status !== 'running' && run.status !== 'pending' && settling(run.id);
  }
  function occupied(projectId: string, except?: string) {
    const candidates = db
      .prepare<[string], { id: string; conversation_id: string; title: string; reserved: number }>(
        `
      SELECT id,conversation_id,title,reserved FROM conversation_delegations d WHERE project_id=?
        AND (reserved=1 OR EXISTS(SELECT 1 FROM runs WHERE conversation_id=d.conversation_id
        AND parent_run_id IS NULL AND status IN ('pending','running','paused') AND json_extract(metadata_json,'$.lane')='foreground')
        OR EXISTS(SELECT 1 FROM conversation_delegated_runs r WHERE r.delegation_id=d.id AND r.terminal_notified=0))`
      )
      .all(projectId);
    return candidates.flatMap(({ id, conversation_id, title, reserved }) => {
      if (conversation_id === except) return [];
      const run = recent(conversation_id)[0];
      return reserved ||
        (run && isSettling(run)) ||
        occupiesSlot(run, !!run && waiting(conversation_id, run).length > 0)
        ? [{ id, conversation_id, title, run_id: run?.id ?? null }]
        : [];
    });
  }
  const activity = createConversationActivityPorts(db, approvals);
  async function state(conversationId: string, runId: string) {
    const records = await activity.runs.readCandidates([conversationId], [runId]);
    const run = exact(conversationId, runId);
    if (!run) return null;
    const scope = selectCommandApprovalRunScope(
      conversationId,
      runId,
      records.get(conversationId) ?? []
    );
    const pending = approvals.readControlPending(conversationId);
    const approval =
      pending?.filter(item => item.status === 'awaiting_reply' && scope.has(item.agent_run_id)) ??
      [];
    const latest = db
      .prepare<
        [string],
        { time: number | null }
      >('SELECT MAX(ts) AS time FROM events WHERE run_id IN (SELECT value FROM json_each(?))')
      .get(JSON.stringify([...scope]));
    return {
      run_id: runId,
      // 中断和用户暂停在运行表里都是 paused，派活的一方要分得清该谁处理。
      status: isInterrupted(run) ? 'interrupted' : run.status,
      last_activity_at: Math.max(
        run.updated,
        latest?.time ?? 0,
        ...approval.map(item => item.requested_at_ms)
      ),
      permission_denied: !!run.denied,
      failure: run.errorMessage ?? run.reason,
      error_code: run.errorCode,
      waiting_for: waitingFor(run, {
        settling: isSettling(run),
        approvalCount: pending ? approval.length : null,
        blocked: leadBlock(conversationId, run) !== null,
      }),
    };
  }
  async function result(conversationId: string, runId: string) {
    const current = await state(conversationId, runId);
    if (!current) return null;
    const answer = readRunFinalAnswer(db, conversationId, runId);
    return {
      ...current,
      answer_status: answer.status,
      final_answer: answer.status === 'ready' ? (answer.message?.content ?? null) : null,
    };
  }
  return { recent, exact, waiting, userSpokeToLead, leadBlock, occupied, state, result, isSettling };
}

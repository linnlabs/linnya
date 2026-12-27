import type Database from 'better-sqlite3';
import { z } from 'zod';
import { ConversationExternalSenderSchema } from '@app/schemas';
import {
  DecisionAnswerSchema, DecisionCardSchema, DecisionProposalSchema, DecisionStatusSchema,
} from '@app/schemas/conversation-decisions';
import { createWorkspaceWriteTransaction } from 'src/infra/sqlite/workspaceWriteTransaction';
import { decisionIdFromDelivery, type ConversationDecisionStore, type StoredDecision } from '../../../application/conversation-decisions';

/** 送达状态归送达登记，不在卡片上再存一份。 */
const StoredAnswerSchema = DecisionAnswerSchema.omit({ delivery: true });
const json = z.string().transform((value): unknown => JSON.parse(value));
const RowSchema = z.object({
  id: z.string(),
  conversationId: z.string(),
  projectId: z.string().nullable(),
  runId: z.string(),
  externalSender: json.pipe(ConversationExternalSenderSchema).nullable(),
  agentId: z.string().nullable(),
  createdAt: z.number(),
  status: DecisionStatusSchema,
  proposal: json.pipe(DecisionProposalSchema),
  replacedBy: z.string().nullable(),
  forward: json.pipe(DecisionCardSchema.shape.forward).nullable(),
  answer: json.pipe(StoredAnswerSchema).nullable(),
  answerReadAt: z.number().nullable(),
});

const SELECT = `SELECT d.id, d.conversation_id AS conversationId, c.project_id AS projectId, d.run_id AS runId,
  d.external_sender AS externalSender, r.agent_spec_id AS agentId, d.answer_read_at AS answerReadAt,
  d.created_at AS createdAt, d.status, d.proposal_json AS proposal, d.replaced_by AS replacedBy,
  d.answer_json AS answer,
  CASE WHEN d.forward_conversation_id IS NOT NULL THEN json_object('conversation_id', d.forward_conversation_id,
    'run_id', d.forward_run_id, 'recommendation', d.forward_recommendation, 'forwarded_at', d.forwarded_at) END AS forward
  FROM conversation_decisions d JOIN conversations c ON c.conversation_id = d.conversation_id
  LEFT JOIN runs r ON r.id = d.run_id`;
const ORDER = 'ORDER BY d.created_at, d.rowid';

/** 已转交的卡始终归用户。只有直接派出、尚未转交的开放卡会随主控资格变化。 */
export function hasOpenLeadDecisions(db: Database.Database, conversationId: string): boolean {
  return !!db.prepare(`SELECT 1 FROM conversation_delegations link
    JOIN conversation_decisions card ON card.conversation_id = link.conversation_id
    WHERE link.lead_conversation_id = ? AND card.status = 'open' AND card.forward_conversation_id IS NULL LIMIT 1`)
    .get(conversationId);
}

/** 只核对此批投递关联的卡。权限上限、摘要文案和早先答过的其他卡都不能证明用户这次作答。 */
export function hasUserDecisionAnswer(db: Database.Database, conversationId: string, deliveryIds: readonly string[]): boolean {
  const ids = deliveryIds.map(decisionIdFromDelivery).filter(id => id !== null);
  return !!db.prepare(`SELECT 1 FROM conversation_decisions WHERE conversation_id = ?
    AND id IN (SELECT value FROM json_each(?)) AND json_extract(answer_json, '$.answered_by') = 'user' LIMIT 1`)
    .get(conversationId, JSON.stringify(ids));
}

/** 用户在这个时间之后答过这段对话自己提的决策卡；主控代答的不算。 */
export function hasUserDecisionSince(db: Database.Database, conversationId: string, since: number): boolean {
  return !!db.prepare(`SELECT 1 FROM conversation_decisions WHERE conversation_id = ?
    AND json_extract(answer_json, '$.answered_by') = 'user' AND json_extract(answer_json, '$.answered_at') > ? LIMIT 1`)
    .get(conversationId, since);
}

const answeredRow = RowSchema.pick({ id: true, conversationId: true, proposal: true }).extend({
  projectId: z.string().min(1), answer: json.pipe(StoredAnswerSchema),
});

/** 转交不改变卡片归属。只读原卡上用户本人已提交的选择，不加载材料或送达详情。 */
export function readUserDecisionAnswers(db: Database.Database, before: number, limit: number) {
  return db.prepare<[number, number], unknown>(`${SELECT}
    JOIN projects p ON p.id = c.project_id AND p.deleted_at IS NULL
    WHERE d.status = 'answered' AND json_extract(d.answer_json, '$.answered_by') = 'user'
      AND json_extract(d.answer_json, '$.answered_at') < ?
    ORDER BY json_extract(d.answer_json, '$.answered_at') DESC, d.rowid DESC LIMIT ?
  `).all(before, limit).map(row => answeredRow.parse(row));
}

export function createSqliteConversationDecisions(db: Database.Database): ConversationDecisionStore {
  function read(where: string, ...params: readonly string[]): StoredDecision[] {
    return db.prepare<unknown[], unknown>(`${SELECT} WHERE ${where} ${ORDER}`).all(...params).map(row => RowSchema.parse(row));
  }
  return {
    writeTransaction: operation => createWorkspaceWriteTransaction(db, operation)(),
    insert(decision) {
      db.prepare('INSERT INTO conversation_decisions (id, conversation_id, run_id, external_sender, created_at, proposal_json) VALUES (?, ?, ?, ?, ?, ?)')
        .run(decision.id, decision.conversationId, decision.runId,
          decision.externalSender && JSON.stringify(decision.externalSender), decision.createdAt, JSON.stringify(decision.proposal));
    },
    get: id => read('d.id = ?', id)[0] ?? null,
    listForConversation: conversationId => read('d.conversation_id = ? OR d.forward_conversation_id = ?', conversationId, conversationId),
    listByOrigin: conversationIds => read('d.conversation_id IN (SELECT value FROM json_each(?))', JSON.stringify(conversationIds)),
    listExternalByProject: projectId => read('d.external_sender IS NOT NULL AND c.project_id = ?', projectId),
    listOpen: () => read("d.status = 'open'"),
    close(id, { runId, replacedBy }) {
      return db.prepare("UPDATE conversation_decisions SET status = ?, replaced_by = ?, closed_run_id = ? WHERE id = ? AND status = 'open'")
        .run(replacedBy === null ? 'withdrawn' : 'replaced', replacedBy, runId, id).changes === 1;
    },
    forward(id, forward) {
      return db.prepare(`UPDATE conversation_decisions
        SET forward_conversation_id = ?, forward_run_id = ?, forward_recommendation = ?, forwarded_at = ?
        WHERE id = ? AND status = 'open' AND forward_conversation_id IS NULL`)
        .run(forward.conversation_id, forward.run_id, forward.recommendation, forward.forwarded_at, id).changes === 1;
    },
    answer(id, answer) {
      return db.prepare("UPDATE conversation_decisions SET status = 'answered', answer_json = ? WHERE id = ? AND status = 'open'")
        .run(JSON.stringify(answer), id).changes === 1;
    },
    markAnswerRead(id, readAt) {
      return db.prepare("UPDATE conversation_decisions SET answer_read_at = ? WHERE id = ? AND status = 'answered' AND answer_read_at IS NULL")
        .run(readAt, id).changes === 1;
    },
  };
}

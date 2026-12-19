import type Database from 'better-sqlite3';
import { decisionDeliveryId } from '../../../application/conversation-decisions';
import { createConversationDeliveryStore } from '../conversation-delivery';
import { notifyConversationDecisionsChanged } from './conversationDecisionSignal';

const RELEASE_FORWARD = `UPDATE conversation_decisions SET forward_conversation_id = NULL, forward_run_id = NULL,
  forward_recommendation = NULL, forwarded_at = NULL WHERE forward_conversation_id = ?`;

/**
 * 对话被删：它提出的卡一起删；主控对话被删时，它留下的转交意见也没有了出处，
 * 卡片回到未转交，由责任规则改判给用户。
 */
export function deleteDecisionsForConversation(db: Database.Database, conversationId: string): void {
  const deleted = db.prepare('DELETE FROM conversation_decisions WHERE conversation_id = ?').run(conversationId).changes;
  const released = db.prepare(RELEASE_FORWARD).run(conversationId).changes;
  // 外键稍后会置空主控编号。即使从未转交、卡片本身没有改动，待答责任也会转给用户。
  const pending = db.prepare(`SELECT 1 FROM conversation_delegations link
    JOIN conversation_decisions card ON card.conversation_id = link.conversation_id
    WHERE link.lead_conversation_id = ? AND card.status = 'open' LIMIT 1`).get(conversationId);
  if (deleted + released > 0 || pending) notifyConversationDecisionsChanged(db);
}

/**
 * 编辑重发或截断：被删的运行提出的卡一起删。它们做过的撤回、替换和转交也没有发生过，
 * 所以更早的旧卡重新打开，否则会留下一张指向不存在的新卡、谁也不能回答的卡。已有的答复是人的决定，不回退。
 * 随卡片删掉的答复若还没送出就一并撤销，不能再把一个已不存在的方案的选择送进对话。
 */
export function deleteDecisionsFromRuns(db: Database.Database, conversationId: string, runIds: readonly string[]): void {
  const ids = JSON.stringify(runIds);
  const removed = db.prepare<[string, string], { id: string }>(
    'DELETE FROM conversation_decisions WHERE conversation_id = ? AND run_id IN (SELECT value FROM json_each(?)) RETURNING id',
  ).all(conversationId, ids);
  createConversationDeliveryStore(db).cancelInTransaction(removed.map(row => decisionDeliveryId(row.id)));
  const changes = [
    db.prepare(`UPDATE conversation_decisions SET status = 'open', replaced_by = NULL, closed_run_id = NULL
      WHERE conversation_id = ? AND closed_run_id IN (SELECT value FROM json_each(?))`).run(conversationId, ids),
    db.prepare(`${RELEASE_FORWARD} AND forward_run_id IN (SELECT value FROM json_each(?))`).run(conversationId, ids),
  ];
  if (removed.length > 0 || changes.some(result => result.changes > 0)) notifyConversationDecisionsChanged(db);
}

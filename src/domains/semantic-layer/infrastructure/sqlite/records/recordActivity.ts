import { RECORD_ACTIVITY_INTERVAL_MS } from '@app/schemas/semantic-field-values';
import { recordCallingRun } from '../../../features/records/functions/recordRequestIdentity';
import type Database from 'better-sqlite3';
import { currentActionActor } from '../../../../action-ledger';
import { SemanticLayerError } from '../../../definitions/semanticLayer';

/** 对话只能从 Host 已绑定的执行上下文取得，插件字段值不参与身份选择。 */
export function callingConversation() {
  return recordCallingRun(currentActionActor())?.conversationId ?? null;
}

/** 删除收尾已持有写锁。回收会保留领取，必须连同行和容器尚在回收站的记录一起处理。 */
export function listConversationRecordClaims(db: Database.Database, conversationId: string) {
  return db.prepare<[string], { id: string; containerId: string; revision: number }>(`
    SELECT r.id, r.container_id AS containerId, v.revision FROM semantic_record_activity a
    JOIN semantic_records r ON r.id = a.record_id
    JOIN semantic_object_values v ON v.object_kind = 'record' AND v.object_id = r.id
    WHERE a.claimed_by = ?
  `).all(conversationId);
}

export function createRecordActivity(db: Database.Database) {
  const read = db.prepare<[string], { claimed_by: string | null }>(
    'SELECT claimed_by FROM semantic_record_activity WHERE record_id=?'
  );
  const history = db.prepare<[string, number], { claimed_by: string }>(
    `SELECT claimed_by FROM semantic_record_claim_versions v WHERE record_id=? AND revision=? AND NOT EXISTS
      (SELECT 1 FROM semantic_record_revoked_claims r WHERE r.record_id=v.record_id AND r.conversation_id=v.claimed_by)`
  );
  const revoked = db.prepare<[string, string]>('SELECT 1 FROM semantic_record_revoked_claims WHERE record_id=? AND conversation_id=?');
  const forget = db.prepare('DELETE FROM semantic_record_revoked_claims WHERE record_id=? AND conversation_id=?');
  const remember = db.prepare('INSERT INTO semantic_record_revoked_claims(record_id,conversation_id) VALUES (?,?)');
  const touch = db.prepare(`UPDATE semantic_record_activity SET last_activity=? WHERE record_id=? AND claimed_by=?
    AND (last_activity IS NULL OR last_activity<=?)`);
  return {
    revoked(id: string, conversation: string | null) { return conversation !== null && !!revoked.get(id, conversation); },
    rememberRevocation(id: string, conversation: string) { remember.run(id, conversation); },
    acceptNewClaim(id: string, conversation: string) { forget.run(id, conversation); },
    claimant(id: string) {
      return read.get(id)?.claimed_by ?? null;
    },
    previous(id: string, revision: number) {
      return history.get(id, revision)?.claimed_by ?? null;
    },
    set(id: string, claimant: string | null, at: number) {
      db.prepare(
        `INSERT INTO semantic_record_activity(record_id,claimed_by,last_activity) VALUES (?,?,?) ON CONFLICT(record_id)
        DO UPDATE SET claimed_by=excluded.claimed_by,last_activity=excluded.last_activity`
      ).run(id, claimant, claimant === null ? null : at);
    },
    claimForCaller() {
      const conversation = callingConversation();
      if (!conversation) throw new SemanticLayerError('invalid_value', '领取需要已绑定的对话');
      return conversation;
    },
    touch(id: string, at: number) {
      return touch.run(at, id, callingConversation(), at - RECORD_ACTIVITY_INTERVAL_MS).changes > 0;
    },
  };
}

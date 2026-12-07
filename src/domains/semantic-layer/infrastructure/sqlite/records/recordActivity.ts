import type Database from 'better-sqlite3';
import { currentActionActor } from '../../../../action-ledger';
import { SemanticLayerError } from '../../../definitions/semanticLayer';

/** 对话只能从 Host 已绑定的执行上下文取得，插件字段值不参与身份选择。 */
function callingConversation() {
  const actor = currentActionActor();
  return actor?.kind === 'external'
    ? actor.run?.conversationId
    : actor?.kind === 'run' || actor?.kind === 'subrun'
      ? actor.conversationId
      : null;
}

export function createRecordActivity(db: Database.Database) {
  const read = db.prepare<[string], { claimed_by: string | null }>(
    'SELECT claimed_by FROM semantic_record_activity WHERE record_id=?'
  );
  const history = db.prepare<[string, number], { claimed_by: string }>(
    'SELECT claimed_by FROM semantic_record_claim_versions WHERE record_id=? AND revision=?'
  );
  return {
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
      return (
        db
          .prepare(
            `UPDATE semantic_record_activity SET last_activity=? WHERE record_id=? AND claimed_by=?
        AND (last_activity IS NULL OR last_activity<=?)`
          )
          .run(at, id, callingConversation() ?? null, at - 60_000).changes > 0
      );
    },
  };
}

import type Database from 'better-sqlite3';
import type {
  SemanticRecordAssertion,
  SemanticRecordBatchResult,
  SemanticRecordChange,
  SemanticRecordPort,
  SemanticRecordWriteOptions,
  SemanticRecordWriteResult,
} from '@linnya/plugin-host-contract/backend/semanticRecords';
import { createWorkspaceWriteTransaction } from '../../../../../infra/sqlite/workspaceWriteTransaction';
import { currentActionActor } from '../../../../action-ledger';
import { batchReceipt } from '../../../features/records/definitions/recordReceipts';
import {
  recordCaller,
  recordRequestHash,
} from '../../../features/records/functions/recordRequestIdentity';

class Rejected extends Error {
  constructor(readonly result: Extract<SemanticRecordBatchResult, { kind: 'rejected' }>) {
    super(result.failure.kind);
  }
}

export function createRecordBatchWriter(
  db: Database.Database,
  project: string,
  actual: (assertion: SemanticRecordAssertion) => number | null,
  withDefinitions: <T>(run: () => T) => T,
  apply: (change: SemanticRecordChange) => SemanticRecordWriteResult,
  revokedFailure: (change: SemanticRecordChange) => Extract<SemanticRecordWriteResult, { kind: 'claim_revoked' }> | null,
): Pick<SemanticRecordPort, 'write' | 'writeBatch'> {
  const run = createWorkspaceWriteTransaction(
    db,
    (
      changes: readonly SemanticRecordChange[],
      assertions: readonly SemanticRecordAssertion[]
    ): SemanticRecordBatchResult => {
      if (changes.length < 1 || changes.length > 500)
        return { kind: 'rejected', changeIndex: null, failure: { kind: 'invalid_batch_size' } };
      for (const [assertionIndex, assertion] of assertions.entries()) {
        const value = actual(assertion);
        if (
          value !==
          (assertion.kind === 'query_count' ? assertion.expectedCount : assertion.expectedRevision)
        ) {
          // 提交常附带同一行的版本断言；被收回的对话需要知道应停止提交。
          for (const [changeIndex, change] of changes.entries()) {
            const failure = revokedFailure(change);
            if (failure) return { kind: 'rejected', changeIndex, failure };
          }
          return {
            kind: 'rejected',
            changeIndex: null,
            failure: { kind: 'assertion_failed', assertionIndex, actual: value },
          };
        }
      }
      const receipts = [];
      for (const [changeIndex, change] of changes.entries()) {
        const result = apply(change);
        if (result.kind !== 'written')
          throw new Rejected({ kind: 'rejected', changeIndex, failure: result });
        receipts.push(result.receipt);
      }
      return { kind: 'written', receipts };
    }
  );
  const lookup = db.prepare<
    [string, string, string],
    { request_hash: string; result_json: string }
  >(
    'SELECT request_hash,result_json FROM semantic_record_receipts WHERE project_id=? AND actor_key=? AND intent=?'
  );
  const save = db.prepare(
    'INSERT INTO semantic_record_receipts(project_id,actor_key,intent,request_hash,result_json) VALUES(?,?,?,?,?)'
  );
  const execute = createWorkspaceWriteTransaction(
    db,
    (
      command: string,
      changes: readonly SemanticRecordChange[],
      options: SemanticRecordWriteOptions = {}
    ): SemanticRecordBatchResult => {
      const { idempotencyKey: key, assertions = [] } = options;
      const actor = recordCaller(currentActionActor()).key;
      const hash = key === undefined ? null : recordRequestHash({ command, changes, assertions });
      const prior = key === undefined ? undefined : lookup.get(project, actor, key);
      if (prior)
        return prior.request_hash === hash
          ? batchReceipt.parse(JSON.parse(prior.result_json))
          : { kind: 'rejected', changeIndex: null, failure: { kind: 'idempotency_conflict' } };
      let result: SemanticRecordBatchResult;
      try {
        result = withDefinitions(() => run(changes, assertions));
      } catch (error) {
        // 内层保存点撤掉本批的行和水位，外层仍持锁，失败回执与成功回执有同样的重放保证。
        if (!(error instanceof Rejected)) throw error;
        result = error.result;
      }
      if (key !== undefined) save.run(project, actor, key, hash, JSON.stringify(result));
      return result;
    }
  );
  return {
    write(change, options) {
      const result = execute('write', [change], options);
      return result.kind === 'written'
        ? { kind: 'written', receipt: result.receipts[0] }
        : result.failure;
    },
    writeBatch: (changes, options) => execute('batch', changes, options),
  };
}

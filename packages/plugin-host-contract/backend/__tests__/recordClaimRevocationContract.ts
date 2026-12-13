import assert from 'node:assert/strict';
import { describe, expect, it } from 'vitest';
import type { RecordClaimRevocationTarget } from '@app/schemas';
import type { SemanticRecordWriteResult } from '../semanticRecords.ts';
import type { RecordClaimFixture } from './semanticRecordClaimContract.ts';

interface Fixture extends RecordClaimFixture {
  project: string;
  reason: string;
  state: string;
  withUserAction<T>(target: RecordClaimRevocationTarget, handler: (event: unknown) => T): Promise<T>;
}
export function defineRecordClaimRevocationContract(name: string, arrange: () => Fixture) {
  const summary = { key: 'fixture.revoke', params: {} };
  function claimed() {
    const f = arrange();
    const { port, containerId, text, withCaller } = f;
    const made = port.write({ kind: 'create', containerId, expectedRevision: 0, positionKey: 'a0', cells: {} });
    assert.equal(made.kind, 'written');
    const { id } = made.receipt;
    withCaller('owner', 'inspect', () => {
      expect(port.write({ kind: 'claim', id, expectedRevision: 1 }).kind).toBe('written');
      expect(port.write({ kind: 'set', id, expectedRevision: 2, cells: { [text]: { value: '已核对' } } }).kind).toBe('written');
    });
    return { ...f, target: { id, projectId: f.project, expectedRevision: 3 } };
  }
  describe(name, () => {
    it('只有本次界面事件能收回指定版本；先前成果保留，被收回的对话不能按新版本继续写', async () => {
      const { port, target, text, reason, state, withCaller, withUserAction } = claimed();
      const { id } = target;
      const change = { id, summary, expectedRevision: 3, cells: { [reason]: { value: '重新安排' }, [state]: { value: '待处理' } } };
      const denied = { kind: 'user_interface_required' };
      expect(port.revokeClaim({ ...target }, change)).toEqual(denied);
      for (const mismatch of [{ projectId: 'elsewhere' }, { id: 'elsewhere' }, { expectedRevision: 2 }]) {
        expect(await withUserAction({ ...target, ...mismatch }, event => port.revokeClaim(event, change))).toEqual(denied);
      }
      const expired = await withUserAction(target, event => event);
      expect(port.revokeClaim(expired, change)).toEqual(denied);
      for (const who of ['owner', 'external'] as const) {
        expect(await withUserAction(target, event => withCaller(who, 'tool', () => port.revokeClaim(event, change)))).toEqual(denied);
      }
      expect(await withUserAction(target, event => port.revokeClaim(event, { ...change, cells: {
        ...change.cells, claimedByConversationId: { value: 'peer' },
      } }))).toMatchObject({ kind: 'readonly_system_field' });
      expect(port.read(id)).toMatchObject({ revision: 3, claimedByConversationId: 'owner', values: { [text]: '已核对' } });
      expect(port.readCellSource(id, reason)).toBeNull();
      await withUserAction(target, event => {
        expect(port.revokeClaim(event, change)).toEqual({ kind: 'written', receipt: { id, revision: 4 } });
        expect(port.revokeClaim(event, change)).toEqual(denied);
      });
      expect(port.read(id)).toMatchObject({ revision: 4, claimedByConversationId: null, lastActivityAt: null,
        values: { [text]: '已核对', [reason]: '重新安排', [state]: '待处理' } });
      expect(port.readCellSource(id, text)).toMatchObject({ kind: 'run', runId: 'owner-run', toolCallId: 'inspect' });
      expect(port.readCellSource(id, reason)).toMatchObject({ kind: 'user' });
      const latest = { ...target, expectedRevision: 4 };
      expect(await withUserAction(latest, event => port.revokeClaim(event, { ...latest, summary, cells: {} })))
        .toEqual({ kind: 'not_claimed', id, currentRevision: 4 });
      withCaller('owner', 'submit', () => {
        const revoked = { kind: 'claim_revoked', id, currentRevision: 4 };
        for (const expectedRevision of [3, 4]) {
          expect(port.write({ kind: 'set', id, expectedRevision, cells: { [text]: { value: '替换' } } })).toEqual(revoked);
          expect(port.write({ kind: 'release', id, expectedRevision })).toEqual(revoked);
        }
        expect(port.write({ kind: 'claim', id, expectedRevision: 3 })).toEqual(revoked);
        expect(port.write({ kind: 'claim', id, expectedRevision: 4 })).toMatchObject({ receipt: { revision: 5 } });
        expect(port.write({ kind: 'set', id, expectedRevision: 5, cells: { [text]: { value: '复核' } } })).toMatchObject({ receipt: { revision: 6 } });
      });
    });

    it.each(['revoke', 'submit'])('收回和带断言的交付争同一版本，只有先提交的一方生效（%s）', async first => {
      const { port, target, reason, withCaller, withUserAction } = claimed();
      const { id, expectedRevision } = target;
      const revoke = () => withUserAction(target, event => port.revokeClaim(event, { id, summary, expectedRevision,
        cells: { [reason]: { value: '收回' } } }));
      const submit = (): SemanticRecordWriteResult => withCaller('owner', 'deliver', () => {
        const result = port.writeBatch([
          { kind: 'set', id, expectedRevision, cells: { [reason]: { value: '交付' } } },
          { kind: 'release', id, expectedRevision: expectedRevision + 1 },
        ], { assertions: [{ kind: 'object_revision', object: { kind: 'record', id }, expectedRevision }], idempotencyKey: 'deliver' });
        return result.kind === 'written' ? { kind: 'written', receipt: result.receipts[1] } : result.failure;
      });
      const results = await Promise.all(first === 'revoke' ? [revoke(), submit()] : [submit(), revoke()]);
      expect(results.map(result => result.kind)).toEqual(['written', first === 'revoke' ? 'claim_revoked' : 'revision_conflict']);
      expect(port.read(id)).toMatchObject({ claimedByConversationId: null, revision: first === 'revoke' ? 4 : 5,
        values: { [reason]: first === 'revoke' ? '收回' : '交付' } });
      expect(submit()).toEqual(results[first === 'revoke' ? 1 : 0]);
    });
  });
}

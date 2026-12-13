import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSemanticRecordPort } from 'src/plugin-sdk/backend/semanticRecords';
import { DatabaseService } from 'src/electron-main/services/database';
import { expect, it } from 'vitest';
import { RECORD_CLAIM_REVOCATION_CHANNEL, type RecordClaimRevocationTarget } from '@app/schemas';
import { defineRecordClaimRevocationContract } from '@linnya/plugin-host-contract/backend/__tests__/semanticRecordContract';
import { clearBackendPluginIpcHandlersForPlugin, registerBackendPluginIpcHandler } from '@plugin/backend/pluginIpcRuntime';
import { createSqliteActionLedger, readStoredCommandActor, withActionActor } from 'src/domains/action-ledger';
import { createBackendRendererRequestRegistry } from '../../../adapters/backend-renderer-requests';
import { registerPluginInvokeRequest } from '../../../adapters/backend-renderer-requests/orchestration/registerPluginInvokeRequest';
import { backendPluginRegistry } from '../../../plugin-registry/registry';
import { clearPluginRuntimeStateForTests, setPluginRuntimeStateForTests } from '../../../plugin-registry/pluginRuntimeState';
import { adaptDocumentTypeBackendDatabase } from '../../../plugin-registry/documentTypeBackendDatabaseAdapter';
import { withPluginRecordActor } from '../orchestration/pluginRecordActor';
import { dispatchRecordClaimRevocation } from '../orchestration/recordClaimRevocationEvent';
import { arrange, claimFixture, cleanup } from './recordPortFixture';

const summary = { key: 'fixture.revoke', params: {} };

function withUserAction<T>(target: RecordClaimRevocationTarget, handler: (event: unknown) => T) {
  const event = {};
  return withActionActor({ kind: 'user' }, () => dispatchRecordClaimRevocation(event, target,
    new AbortController().signal, async () => handler(event)));
}

defineRecordClaimRevocationContract('Host 收回领取', () => {
  const { db, port, project, containerId, fields, text } = claimFixture();
  const reason = fields.create({ name: '处理原因', valueType: 'text' }).id;
  const state = fields.create({ name: '处理状态', valueType: 'text' }).id;
  return { port, project, containerId, text, reason, state, withUserAction, withCaller(who, toolCallId, operation) {
    const actor = readStoredCommandActor(db, `${who}-run`, who, toolCallId);
    assert.ok(actor.kind === 'run' || actor.kind === 'subrun');
    return withPluginRecordActor(who === 'external' ? { kind: 'external', run: actor } : actor, operation);
  } };
});

it('实际插件 handler 在自己的事务中收回领取，外层回滚撤掉历史和账目，重新点击只记一笔', async () => {
  const { db, port, project, containerId, layer, text } = claimFixture();
  const made = port.write({ kind: 'create', containerId, expectedRevision: 0, positionKey: 'a0', cells: {} });
  assert.equal(made.kind, 'written');
  const { id } = made.receipt;
  const ref = { kind: 'record', id } as const;
  const actor = readStoredCommandActor(db, 'owner-run', 'owner', 'claim');
  withActionActor(actor, () => expect(port.write({ kind: 'claim', id, expectedRevision: 1 }).kind).toBe('written'));
  const target = { id, expectedRevision: 2, projectId: project };
  const pluginId = 'revocation-fixture', channel = 'review';
  backendPluginRegistry.register({ meta: { id: pluginId, name: 'Review', version: '1.0.0', description: 'Review fixture',
    developer: 'Fixture', builtin: true }, ipc: { channels: [channel], register() {} } });
  setPluginRuntimeStateForTests({ enabledPluginIds: [pluginId] });
  cleanup.push(clearPluginRuntimeStateForTests, () => clearBackendPluginIpcHandlersForPlugin(pluginId));
  const registry = createBackendRendererRequestRegistry();
  registerPluginInvokeRequest(registry, () => db, async () => {});
  const plugin = adaptDocumentTypeBackendDatabase(db);
  plugin.prepare('CREATE TABLE review_receipts(id TEXT PRIMARY KEY)').run();
  registerBackendPluginIpcHandler(pluginId, channel, (event, abort) => plugin.transaction(() => {
    const result = port.revokeClaim(event, { ...target, summary, cells: abort ? { [text]: { value: '尚未确认' } } : {} });
    if (result.kind !== 'written') return result.kind;
    plugin.prepare('INSERT INTO review_receipts VALUES (?)').run(id);
    if (abort) throw Error('撤销审核');
    return result.kind;
  }).immediate());
  const context = { rendererSessionId: 'window', signal: new AbortController().signal };
  const invoke = (abort: boolean) => registry.invoke(RECORD_CLAIM_REVOCATION_CHANNEL, [{ pluginId, channel, target, payload: abort }], context);
  expect(await registry.invoke('plugin:invoke', [{ pluginId, channel, target, payload: false }], context)).toBe('user_interface_required');
  expect(await invoke(true)).toMatchObject({ success: false, error: '撤销审核' });
  const ledger = createSqliteActionLedger(db);
  expect(ledger.listObjectActions(project, ref, 10)).toHaveLength(2);
  expect(plugin.prepare('SELECT id FROM review_receipts').all()).toEqual([]);
  expect(port.readCellSource(id, text)).toBeNull();
  withActionActor(actor, () => expect(port.write({ kind: 'set', id, expectedRevision: 2, cells: {} }).kind).toBe('written'));
  expect(port.read(id)).toMatchObject({ revision: 2, claimedByConversationId: 'owner' });
  const start = Date.now();
  expect(await invoke(false)).toBe('written');
  const [entry] = ledger.listObjectActions(project, ref, 10);
  expect(entry).toMatchObject({ actorKind: 'user', action: 'revoke_claim', beforeRef: '2', afterRef: '3', fieldIds: [] });
  expect(entry.recordedAt).toBeGreaterThanOrEqual(start);
  expect(entry.recordedAt).toBeLessThanOrEqual(Date.now());
  expect(plugin.prepare('SELECT id FROM review_receipts').all()).toEqual([{ id }]);
  expect(() => withActionActor(actor, () => layer.setValues({ projectId: project, ref, expectedRevision: 3 }, {})))
    .toThrow(expect.objectContaining({ code: 'claim_revoked' }));
  layer.restoreObject({ projectId: project, ref, expectedRevision: 3 }, 2);
  expect(port.read(id)?.claimedByConversationId).toBeNull();
});

it('重开数据库后原对话仍收到收回原因，彻底删除容器后收回标记和细账一起清理', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'record-revocation-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'workspace.sqlite');
  const { port, service, project, containerId, text } = arrange(path);
  const made = port.write({ kind: 'create', containerId, expectedRevision: 0, positionKey: 'a0', cells: {} });
  assert.equal(made.kind, 'written');
  const { id } = made.receipt;
  const owner = { kind: 'run', conversationId: 'inspect', runId: 'inspect-run', rootRunId: 'inspect-run', parentRunId: null, toolCallId: null } as const;
  expect(withActionActor(owner, () => port.write({ kind: 'claim', id, expectedRevision: 1 })).kind).toBe('written');
  const target = { projectId: project, id, expectedRevision: 2 };
  expect(await withUserAction(target, event => port.revokeClaim(event, { ...target, summary, cells: {} }))).toMatchObject({ receipt: { revision: 3 } });
  service.close();
  const reopened = new DatabaseService(path);
  reopened.initialize();
  cleanup.push(() => reopened.close());
  const db = reopened.getDb();
  const next = createSemanticRecordPort(adaptDocumentTypeBackendDatabase(db), project);
  expect(withActionActor(owner, () => next.write({ kind: 'set', id, expectedRevision: 3, cells: { [text]: { value: '补交' } } })))
    .toEqual({ kind: 'claim_revoked', id, currentRevision: 3 });
  db.prepare('DELETE FROM workspace_nodes WHERE id=?').run(containerId);
  expect(next.read(id)).toBeNull();
  expect(db.prepare('SELECT 1 FROM semantic_record_revoked_claims WHERE record_id=?').get(id)).toBeUndefined();
  expect(db.prepare('SELECT 1 FROM action_ledger_record_entries WHERE record_id=?').get(id)).toBeUndefined();
});

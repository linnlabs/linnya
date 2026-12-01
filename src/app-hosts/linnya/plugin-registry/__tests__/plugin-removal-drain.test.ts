import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BackendPluginHiddenWorker } from '@linnya/plugin-host-contract/backend';

vi.mock('@plugin/backend/pluginIpcRuntime', () => ({
  clearBackendPluginIpcHandlersForPlugin: vi.fn(),
  registerBackendPluginIpcHandler: vi.fn(),
}));

import * as builtin from '../builtin';
import * as runtime from '../pluginRuntimeState';
import { backendPluginRegistry } from '../registry';
import { acquireBackendPluginCliInvocation, clearBackendPluginClisForTests } from '../pluginCliInvocationRuntime';
import { clearSyncedBackendPluginRuntimeEffectsForTests } from '../runtimeEffectRuntime';
import { clearSyncedBackendPluginHiddenWorkersForTests } from '../hiddenWorkerPluginRuntime';
import {
  clearBackendHiddenWorkerRuntimePortForTesting,
  installBackendHiddenWorkerRuntimePort,
} from '../../desktop-capabilities/registry/backendHiddenWorkerRuntimeRegistry';

const REMOVED = 'removed-plugin-fixture';
const KEPT = 'kept-plugin-fixture';

function hiddenWorker(id: string): BackendPluginHiddenWorker {
  return {
    id,
    requestChannel: `${id}:request`,
    responseChannel: `${id}:response`,
    readyChannel: `${id}:ready`,
    workerHtmlPath: `${id}.html`,
    preloadPath: `${id}.js`,
    createRequestPayload: () => ({ requestId: 'r', payload: null }),
    parseResponsePayload: () => ({ requestId: 'r', response: null }),
    parseReadyPayload: () => {},
  };
}

function registerFixturePlugin(pluginId: string, events: string[]): void {
  backendPluginRegistry.register({
    meta: { id: pluginId, name: pluginId, version: '1.0.0', description: 'Removal drain fixture',
      developer: 'Linnya', builtin: true, dependsOn: [] },
    pluginCli: { prepare: () => ({ status: 'completed', result: { exitCode: 0, stdout: '', stderr: '' } }) },
    runtimeEffects: [{ id: `${pluginId}-effect`, activate() {}, deactivate() { events.push(`${pluginId}:effect-stopped`); } }],
    hiddenWorkers: [hiddenWorker(`${pluginId}-worker`)],
  }, { allowPluginCli: true });
}

beforeEach(() => {
  builtin.resetBackendPluginRegistrationForRuntimeChange();
  runtime.clearPluginRuntimeStateForTests();
});

afterEach(async () => {
  await clearBackendPluginClisForTests();
  await clearSyncedBackendPluginRuntimeEffectsForTests();
  await clearSyncedBackendPluginHiddenWorkersForTests();
  clearBackendHiddenWorkerRuntimePortForTesting();
  runtime.clearPluginRuntimeStateForTests();
  builtin.resetBackendPluginRegistrationForRuntimeChange();
});

describe('插件卸载前收口运行资源', () => {
  it('在途 CLI 收口、运行效果与 hiddenWorker 停下之后才放行删除，其他启用插件不受影响', async () => {
    const events: string[] = [];
    const workers = new Set<string>();
    const unexpected = () => { throw new Error('fixture workers are never invoked'); };
    installBackendHiddenWorkerRuntimePort({
      registerHiddenWorker: async worker => { workers.add(worker.id); },
      unregisterHiddenWorker: async workerId => {
        events.push(`${workerId}:unregistered`);
        return workers.delete(workerId);
      },
      hasHiddenWorker: workerId => workers.has(workerId),
      listHiddenWorkerIds: () => [...workers],
      ensureHiddenWorkerReady: unexpected, touchHiddenWorker: unexpected, invokeHiddenWorker: unexpected,
    });
    builtin.ensureBuiltinBackendPluginsRegistered({ applicationVersion: '0.0.38' });
    registerFixturePlugin(REMOVED, events);
    registerFixturePlugin(KEPT, events);
    // 卸载提交前数据库里它仍是启用状态。
    runtime.setPluginRuntimeStateForTests({ installedPluginIds: [REMOVED, KEPT], enabledPluginIds: [REMOVED, KEPT] });
    await builtin.syncRegisteredBackendPluginRuntimeResources();
    expect(workers).toEqual(new Set([`${REMOVED}-worker`, `${KEPT}-worker`]));

    const [registration] = backendPluginRegistry.getPluginCliRegistrations(new Set([REMOVED]));
    if (!registration) throw new Error('missing fixture CLI');
    const lease = acquireBackendPluginCliInvocation(registration);
    if (!lease) throw new Error('missing CLI lease');
    lease.signal.addEventListener('abort', () => events.push('cli-aborted'));

    let drained = false;
    const draining = builtin.drainBackendPluginRuntimeForRemoval(REMOVED).then(() => { drained = true; });
    await Promise.resolve();
    // CLI 还在收尾（可能正在写它的表）：不能放行删除，也不能先撤资源。
    expect(lease.signal.aborted).toBe(true);
    expect(acquireBackendPluginCliInvocation(registration)).toBeUndefined();
    expect(drained).toBe(false);
    expect(events).toEqual(['cli-aborted']);

    events.push('cli-settled');
    lease.release();
    await draining;

    expect(events).toEqual([
      'cli-aborted',
      'cli-settled',
      `${REMOVED}:effect-stopped`,
      `${REMOVED}-worker:unregistered`,
    ]);
    expect(workers).toEqual(new Set([`${KEPT}-worker`]));
    const [keptCli] = backendPluginRegistry.getPluginCliRegistrations(new Set([KEPT]));
    if (!keptCli) throw new Error('missing kept fixture CLI');
    const keptLease = acquireBackendPluginCliInvocation(keptCli);
    expect(keptLease).toBeDefined();
    keptLease?.release();
  });
});

import Database from 'better-sqlite3';
import { expect, it, vi } from 'vitest';
import { GENERATION_BEGIN_CHANNEL, GENERATION_DECIDE_CHANNEL, GenerationReplySchema } from '@app/schemas';
import type { BackendPluginCliContribution } from '@linnya/plugin-host-contract/backend';
import { registerBackendPluginIpcHandler, clearBackendPluginIpcHandlersForPlugin } from '@plugin/backend/pluginIpcRuntime';
import { submitPluginGeneration } from '@plugin/backend/pluginGeneration';
import { PROJECT_SCHEMAS, createProjectLifecycle } from 'src/domains/projects';
import { createBackendRendererRequestRegistry } from '../../../adapters/backend-renderer-requests';
import { registerPluginInvokeRequest } from '../../../adapters/backend-renderer-requests/orchestration/registerPluginInvokeRequest';
import { activateDesiredBackendPluginClis, clearBackendPluginClisForTests } from '../../../plugin-registry/pluginCliInvocationRuntime';
import { setPluginRuntimeStateForTests, clearPluginRuntimeStateForTests } from '../../../plugin-registry/pluginRuntimeState';
import { backendPluginRegistry } from '../../../plugin-registry/registry';
import { invokePluginCliContribution } from '../../plugin-cli-shell-bridge/orchestration/invokePluginCliContribution';

it('同一后端从已准入的界面、普通 IPC 和命令进入，只有界面请求得到本次确认', async () => {
  const db = new Database(':memory:');
  const pluginId = 'generation-fixture';
  const channel = 'make';
  const saved = vi.fn();
  try {
    db.exec(PROJECT_SCHEMAS.join(';'));
    const projectId = createProjectLifecycle(db).create({ name: 'Drafts' });
    const generate = async (event: unknown) => {
      const start = await submitPluginGeneration(event, { projectId, kind: 'image', maxConcurrency: 1,
        items: [{ id: 'a', prompt: 'draft', count: 2, shape: { kind: 'size', size: '2K' } }] }, saved);
      if (start.status !== 'started') return start.status;
      await start.batch.settled();
      const [item] = start.batch.progress().items;
      return item.state === 'failed' ? item.reason : item.state;
    };
    backendPluginRegistry.register({ meta: { id: pluginId, name: 'Studio', version: '1.0.0',
      description: 'Generation fixture', developer: 'Fixture', builtin: true }, ipc: { channels: [channel], register() {} } });
    setPluginRuntimeStateForTests({ enabledPluginIds: [pluginId] });
    registerBackendPluginIpcHandler(pluginId, channel, generate);
    const registry = createBackendRendererRequestRegistry();
    registerPluginInvokeRequest(registry, () => db, async () => {});
    const args = [{ pluginId, channel, payload: {} }];
    const context = { rendererSessionId: 'fixture-window', signal: new AbortController().signal };
    expect(await registry.invoke('plugin:invoke', args, context)).toBe('user_interface_required');
    const prompt = GenerationReplySchema.parse(await registry.invoke(GENERATION_BEGIN_CHANNEL, args, context));
    if (prompt.stage !== 'confirm') throw new Error('expected generation prompt');
    expect(prompt.prompt).toEqual({ kind: 'image', pluginName: 'Studio', projectName: 'Drafts', itemCount: 1, imageCount: 2 });
    expect(await registry.invoke(GENERATION_DECIDE_CHANNEL, [{ id: prompt.id, answer: { modelId: null } }], context))
      .toEqual({ stage: 'result', value: 'image_generation.model_not_configured' });

    const cli: BackendPluginCliContribution = { prepare: () => ({ status: 'ready', plan: {
      access: { internalDataAccess: 'write', conversationFiles: 'none', externalFiles: 'denied', network: 'denied', guiControl: 'denied', localIpcControl: 'denied' },
      async execute(context) { return { exitCode: 0, stdout: await generate(context), stderr: '' }; },
    } }) };
    activateDesiredBackendPluginClis([{ pluginId, cli }]);
    const result = await invokePluginCliContribution({ target: { kind: 'plugin', pluginId }, argv: ['generate'],
      scope: { conversationId: 'conversation', agentRunId: 'run', conversationRoot: '.', invocationIdPrefix: 'fixture',
        permission: { internalDataAccess: 'allowed', effectiveLevel: 'full_access' }, permissionSubject: 'test',
        hostInference: { status: 'available' }, signals: [] },
      dependencies: { resolveCli: () => ({ pluginId, cli }), internalDataContext: {}, createInvocationId: () => 'one', readConversationProjectId: async () => projectId },
    });
    expect(result.stdout).toBe('user_interface_required');
    expect(saved).not.toHaveBeenCalled();
  } finally {
    await clearBackendPluginClisForTests();
    clearPluginRuntimeStateForTests();
    clearBackendPluginIpcHandlersForPlugin(pluginId);
    db.close();
  }
});

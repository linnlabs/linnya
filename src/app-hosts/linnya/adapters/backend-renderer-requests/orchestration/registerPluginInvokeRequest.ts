import type Database from 'better-sqlite3';
import { z } from 'zod';
import { errorToString } from '@linnya/foundation';
import { dispatchRecordClaimRevocation, type CancelClaimRevocationRun } from '../../../application/semantic-records/orchestration/recordClaimRevocationEvent';
import { RECORD_CLAIM_REVOCATION_CHANNEL, RecordClaimRevocationTargetsSchema, GENERATION_BEGIN_CHANNEL, GENERATION_DECIDE_CHANNEL, GenerationDecisionSchema } from '@app/schemas';
import { invokeBackendPluginIpcHandler } from '@plugin/backend/pluginIpcRuntime';
import { dispatchPluginInvoke } from 'src/electron-main/ipc/handlers/plugins/pluginInvokeDispatcher';
import { createProjectLifecycle } from 'src/domains/projects';
import { modelCatalog } from 'src/domains/model-catalog';
import { getAppDataPath } from 'src/shared/utils/pathManager';
import { createGenerationInteraction } from '../../../application/plugin-generation/orchestration/generationInteraction';
import { createPluginGenerationExecution } from '../../../application/plugin-generation/orchestration/executePluginGeneration';
import { createImageGenerationPort, describeImageGenerationModel } from '../../image-generation';
import { createDefaultHostInferencePort, createTextGenerationPort } from '../../inference';
import { getRegisteredBackendPluginIpcChannels, listRegisteredBackendPluginMetas } from '../../../plugin-registry/builtin';
import { getPluginRuntimeState, isPluginRuntimeEnabled } from '../../../plugin-registry/pluginRuntimeState';
import type { BackendRendererRequestRegistryPort } from '../definitions/backendRendererRequest';
import { createPluginRendererEvent } from './createPluginRendererEvent';
import { createClaimRevocationNoticeStore } from '../../persistence/claim-revocation-notices';

const invokeRequest = z.object({ pluginId: z.string().trim().min(1), channel: z.string().min(1), payload: z.unknown() }).strict();

export function registerPluginInvokeRequest(registry: BackendRendererRequestRegistryPort, readDb: () => Database.Database,
  cancelRun: CancelClaimRevocationRun): void {
  const dispatch = { getRuntimeState: getPluginRuntimeState, listAllowedChannels: getRegisteredBackendPluginIpcChannels, invokeHandler: invokeBackendPluginIpcHandler };
  registry.handleWithContext('plugin:invoke', (context, request) =>
    dispatchPluginInvoke(pluginId => context && createPluginRendererEvent(context, readDb, pluginId), request, dispatch));

  const revocation = invokeRequest.extend({ target: RecordClaimRevocationTargetsSchema });
  registry.handleWithContext(RECORD_CLAIM_REVOCATION_CHANNEL, (context, raw) => {
    if (!context) return { success: false, error: 'user_interface_required' };
    const { target, ...request } = revocation.parse(raw);
    const event = createPluginRendererEvent(context, readDb, request.pluginId);
    return dispatchRecordClaimRevocation(event, target, context.signal, () => dispatchPluginInvoke(() => event, request, dispatch), async noticeIds => {
      const notices = createClaimRevocationNoticeStore(readDb());
      const targets = new Map(noticeIds.flatMap(id => {
        const run = notices.stopTarget(id);
        return run ? [[run.runId, run.conversationId] as const] : [];
      }));
      const results = await Promise.allSettled([...targets].map(([runId, conversationId]) => cancelRun(runId, conversationId)));
      const failure = results.find(result => result.status === 'rejected');
      if (failure?.status === 'rejected') throw new Error(`领取已结束，但停止当前回复失败。${errorToString(failure.reason)}`);
    });
  });

  const interaction = createGenerationInteraction(createPluginGenerationExecution({ db: readDb, appDataRoot: getAppDataPath,
    text: () => createTextGenerationPort({ inferencePort: createDefaultHostInferencePort() }), image: createImageGenerationPort,
    async supportsReferences(id) {
      await modelCatalog.initialize();
      return describeImageGenerationModel(modelCatalog.getModel(id)).referenceImages;
    },
  }), id => createProjectLifecycle(readDb()).get(id).name, isPluginRuntimeEnabled);
  registry.handleWithContext(GENERATION_BEGIN_CHANNEL, (context, raw) => {
    if (!context) throw new Error('user_interface_required');
    const request = invokeRequest.parse(raw);
    const event = createPluginRendererEvent(context, readDb, request.pluginId);
    const plugin = listRegisteredBackendPluginMetas().find(meta => meta.id === request.pluginId);
    if (!plugin) throw new Error('generation_plugin_unavailable');
    return interaction.begin({ event, pluginId: plugin.id, pluginName: plugin.name, sessionId: context.rendererSessionId, signal: context.signal },
      () => dispatchPluginInvoke(() => event, request, dispatch));
  });
  registry.handleWithContext(GENERATION_DECIDE_CHANNEL, (context, raw) => {
    if (!context) throw new Error('user_interface_required');
    return interaction.decide(context.rendererSessionId, GenerationDecisionSchema.parse(raw));
  });
}

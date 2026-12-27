import { InboxSignalSchema } from '@app/schemas/inbox';
import { JsonValueSchema } from '@app/schemas/json-value';
import { PluginInstallProgressEventSchema } from '@app/schemas/plugins/install-progress';
import { WorkspaceMutationEventSchema } from '@app/schemas/workspace-mutation-events';
import { z, type ZodType } from 'zod';
import type { AppServerRpcPeer, AppServerRpcHandler, AppServerRpcHandlerRegistry } from '../../app-server-rpc';
import type { BackendRendererIntegrationPort } from '../definitions/backendRendererIntegrationPort';

export const DESKTOP_RENDERER_TRANSCRIPTION_PROGRESS_RPC_METHOD =
  'desktop.renderer_integration.transcription.progress' as const;
export const DESKTOP_RENDERER_WORKSPACE_MUTATION_RPC_METHOD =
  'desktop.renderer_integration.workspace.mutation' as const;
export const DESKTOP_RENDERER_PLUGIN_PUSH_RPC_METHOD =
  'desktop.renderer_integration.plugin.push' as const;
export const DESKTOP_RENDERER_TODOS_CHANGED_RPC_METHOD =
  'desktop.renderer_integration.todos.changed' as const;
export const DESKTOP_RENDERER_PLUGINS_CHANGED_RPC_METHOD =
  'desktop.renderer_integration.plugins.changed' as const;
export const DESKTOP_RENDERER_PLUGIN_DATA_CHANGED_RPC_METHOD =
  'desktop.renderer_integration.plugins.data_changed' as const;
export const DESKTOP_RENDERER_PLUGIN_INSTALL_PROGRESS_RPC_METHOD =
  'desktop.renderer_integration.plugins.install_progress' as const;

export const DESKTOP_RENDERER_MODELS_CHANGED_RPC_METHOD =
  'desktop.renderer_integration.models.changed' as const;
export const DESKTOP_RENDERER_CONVERSATION_ACTIVITY_CHANGED_RPC_METHOD =
  'desktop.renderer_integration.conversation_activity.changed' as const;
export const DESKTOP_RENDERER_CONVERSATION_DECISIONS_CHANGED_RPC_METHOD =
  'desktop.renderer_integration.conversation_decisions.changed' as const;

export const DESKTOP_RENDERER_WORKBENCH_CHANGED_RPC_METHOD = 'desktop.renderer_integration.workbench.changed' as const;

export const DESKTOP_RENDERER_INBOX_CHANGED_RPC_METHOD = 'desktop.renderer.inbox_changed';
export const DESKTOP_RENDERER_SCHEDULED_TASKS_CHANGED_RPC_METHOD = 'desktop.renderer.scheduled_tasks_changed' as const;
export const DESKTOP_RENDERER_CUSTOM_AGENTS_CHANGED_RPC_METHOD = 'desktop.renderer.custom_agents_changed' as const;

export const RendererIntegrationVoidRpcSchema = z.null();
export const RendererIntegrationWorkbenchChangedRpcSchema = z.boolean();
export const RendererIntegrationPluginDataChangedRpcSchema = z.string().min(1);
export const RendererIntegrationPluginInstallProgressRpcSchema = PluginInstallProgressEventSchema;

export const RendererIntegrationTranscriptionProgressRpcSchema = z.object({
  stage: z.string(),
  percent: z.number().finite(),
  message: z.string(),
  timestamp: z.number().finite(),
}).strict();

export const RendererIntegrationWorkspaceMutationRpcSchema = WorkspaceMutationEventSchema;

export const RendererIntegrationPluginPushRpcSchema = z.object({
  pluginId: z.string().min(1),
  channel: z.string().min(1),
  payload: z.record(z.string(), JsonValueSchema),
}).strict();

export const RendererIntegrationTodosChangedRpcSchema = z.object({
  projectId: z.string().min(1),
}).strict();

/** App Server 只取得既有 Renderer integration port；raw RPC 不进入业务 feature。 */
export function createBackendRendererIntegrationRpcClient(input: {
  readonly rpc: Pick<AppServerRpcPeer, 'request'>;
  readonly onAsyncFailure: (error: Error) => void;
}): BackendRendererIntegrationPort {
  const publish = (method: string, payload: unknown, schema: ZodType = JsonValueSchema): void => {
    let jsonPayload;
    try {
      jsonPayload = JsonValueSchema.parse(schema.parse(omitAbsentObjectFields(payload)));
    } catch (error: unknown) {
      input.onAsyncFailure(toError(error));
      return;
    }
    void input.rpc
      .request(method, jsonPayload)
      .then(RendererIntegrationVoidRpcSchema.parse)
      .catch((error: unknown) => input.onAsyncFailure(toError(error)));
  };

  const port: BackendRendererIntegrationPort = {
    publishTranscriptionProgress(event) {
      publish(
        DESKTOP_RENDERER_TRANSCRIPTION_PROGRESS_RPC_METHOD,
        event,
        RendererIntegrationTranscriptionProgressRpcSchema
      );
    },
    publishWorkspaceMutation(event) {
      publish(
        DESKTOP_RENDERER_WORKSPACE_MUTATION_RPC_METHOD,
        event,
        RendererIntegrationWorkspaceMutationRpcSchema
      );
    },
    publishPluginRendererPush(envelope) {
      publish(
        DESKTOP_RENDERER_PLUGIN_PUSH_RPC_METHOD,
        envelope,
        RendererIntegrationPluginPushRpcSchema
      );
    },
    publishTodosChanged(projectId) {
      publish(
        DESKTOP_RENDERER_TODOS_CHANGED_RPC_METHOD,
        { projectId },
        RendererIntegrationTodosChangedRpcSchema
      );
    },
    publishModelsChanged() {
      publish(DESKTOP_RENDERER_MODELS_CHANGED_RPC_METHOD, null);
    },
    publishPluginsChanged(uninstalledPluginId) {
      publish(DESKTOP_RENDERER_PLUGINS_CHANGED_RPC_METHOD, uninstalledPluginId ?? null);
    },
    publishPluginDataChanged(pluginId) {
      publish(DESKTOP_RENDERER_PLUGIN_DATA_CHANGED_RPC_METHOD, pluginId, RendererIntegrationPluginDataChangedRpcSchema);
    },
    publishPluginInstallProgress(event) {
      publish(DESKTOP_RENDERER_PLUGIN_INSTALL_PROGRESS_RPC_METHOD, event, RendererIntegrationPluginInstallProgressRpcSchema);
    },
    publishInboxChanged(signal) { publish(DESKTOP_RENDERER_INBOX_CHANGED_RPC_METHOD, signal, InboxSignalSchema); },
    publishScheduledTasksChanged() { publish(DESKTOP_RENDERER_SCHEDULED_TASKS_CHANGED_RPC_METHOD, null); },
    publishCustomAgentsChanged() { publish(DESKTOP_RENDERER_CUSTOM_AGENTS_CHANGED_RPC_METHOD, null); },
    publishConversationActivityChanged() {
      publish(DESKTOP_RENDERER_CONVERSATION_ACTIVITY_CHANGED_RPC_METHOD, null);
    },
    publishWorkbenchChanged(stepOnly) {
      publish(DESKTOP_RENDERER_WORKBENCH_CHANGED_RPC_METHOD, stepOnly, RendererIntegrationWorkbenchChangedRpcSchema);
    },
    publishConversationDecisionsChanged() {
      publish(DESKTOP_RENDERER_CONVERSATION_DECISIONS_CHANGED_RPC_METHOD, null);
    },
  };
  return Object.freeze(port);
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

/**
 * Worker 的结构化克隆会保留可选字段的 undefined；JSON RPC 使用省略字段的语义。
 * 只省略对象内的未提供字段；数组空项、非有限数、函数等仍交由严格 DTO 拒绝。
 */
function omitAbsentObjectFields(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(omitAbsentObjectFields);
  if (
    typeof value !== 'object' ||
    value === null ||
    Object.getPrototypeOf(value) !== Object.prototype
  )
    return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, child]) => child !== undefined)
      .map(([key, child]) => [key, omitAbsentObjectFields(child)])
  );
}

/** Main 只投影已验证的业务事实，不接收 Renderer channel 名或任意 Electron 调用。 */
export function createDesktopRendererIntegrationRpcHandlers(
  port: BackendRendererIntegrationPort,
): AppServerRpcHandlerRegistry {
  function notification<T>(
    method: string,
    schema: ZodType<T>,
    publish: (event: T) => void,
  ): [string, AppServerRpcHandler] {
    return [method, payload => {
      publish(schema.parse(payload));
      return null;
    }];
  }

  return new Map([
    notification(DESKTOP_RENDERER_TRANSCRIPTION_PROGRESS_RPC_METHOD,
      RendererIntegrationTranscriptionProgressRpcSchema, event => port.publishTranscriptionProgress(event)),
    notification(DESKTOP_RENDERER_WORKSPACE_MUTATION_RPC_METHOD,
      RendererIntegrationWorkspaceMutationRpcSchema, event => port.publishWorkspaceMutation(event)),
    notification(DESKTOP_RENDERER_PLUGIN_PUSH_RPC_METHOD,
      RendererIntegrationPluginPushRpcSchema, event => port.publishPluginRendererPush(event)),
    notification(DESKTOP_RENDERER_TODOS_CHANGED_RPC_METHOD,
      RendererIntegrationTodosChangedRpcSchema, ({ projectId }) => port.publishTodosChanged(projectId)),
    notification(DESKTOP_RENDERER_MODELS_CHANGED_RPC_METHOD,
      RendererIntegrationVoidRpcSchema, () => port.publishModelsChanged()),
    notification(DESKTOP_RENDERER_PLUGINS_CHANGED_RPC_METHOD,
      RendererIntegrationPluginDataChangedRpcSchema.nullable(), id => port.publishPluginsChanged(id ?? undefined)),
    notification(DESKTOP_RENDERER_PLUGIN_DATA_CHANGED_RPC_METHOD,
      RendererIntegrationPluginDataChangedRpcSchema, id => port.publishPluginDataChanged(id)),
    notification(DESKTOP_RENDERER_PLUGIN_INSTALL_PROGRESS_RPC_METHOD,
      RendererIntegrationPluginInstallProgressRpcSchema, event => port.publishPluginInstallProgress(event)),
    notification(DESKTOP_RENDERER_INBOX_CHANGED_RPC_METHOD, InboxSignalSchema, signal => port.publishInboxChanged(signal)),
    notification(DESKTOP_RENDERER_SCHEDULED_TASKS_CHANGED_RPC_METHOD,
      RendererIntegrationVoidRpcSchema, () => port.publishScheduledTasksChanged()),
    notification(DESKTOP_RENDERER_CUSTOM_AGENTS_CHANGED_RPC_METHOD,
      RendererIntegrationVoidRpcSchema, () => port.publishCustomAgentsChanged()),
    notification(DESKTOP_RENDERER_CONVERSATION_ACTIVITY_CHANGED_RPC_METHOD,
      RendererIntegrationVoidRpcSchema, () => port.publishConversationActivityChanged()),
    notification(DESKTOP_RENDERER_WORKBENCH_CHANGED_RPC_METHOD,
      RendererIntegrationWorkbenchChangedRpcSchema, stepOnly => port.publishWorkbenchChanged(stepOnly)),
    notification(DESKTOP_RENDERER_CONVERSATION_DECISIONS_CHANGED_RPC_METHOD,
      RendererIntegrationVoidRpcSchema, () => port.publishConversationDecisionsChanged()),
  ]);
}

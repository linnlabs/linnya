import { registerInboxRequests } from './registerInboxRequests';
import { createProjectInbox } from '../../../application/inbox';
import { createSqliteInbox } from '../../persistence/inbox/sqliteInbox';
import { workspaceSchemaWorker } from '../../semantic-schema-worker/schemaWorker';
import { getEnabledProjectTemplates } from '../../../plugin-registry/registeredContributions';
import { registerProjectTrashRequests } from './registerProjectTrashRequests';
import { registerScheduledTaskRequests } from './registerScheduledTaskRequests';
import { registerConversationAttentionRequests } from './registerConversationAttentionRequests';
import { registerMarkdownRevisionSettingsRequests } from './registerMarkdownRevisionSettingsRequests';
import { registerCustomAgentRequests } from './registerCustomAgentRequests';
import type { CredentialStoragePort } from '../../../../../shared/credential-storage';
import { registerProjectHandlers } from 'src/electron-main/ipc/handlers/projects/project-ipc';
import { createProjectLifecycle } from 'src/domains/projects';
import { createHostProjectLocalFolders } from '../../project-local-folder';
import type { BackendRuntimeOwner } from '../../../backend-runtime/orchestration/backendRuntimeOwner';
import { registerWorkspaceHandlers } from 'src/electron-main/ipc/handlers/workspace/workspace-ipc';
import { registerAgentsHandlers } from 'src/electron-main/ipc/handlers/workspace/agents-ipc';
import { registerTodoHandlers } from 'src/electron-main/ipc/handlers/todo/todo-ipc';
import { registerMarkdownDocumentHandlers } from 'src/electron-main/ipc/handlers/workspace/documents/markdown_document/document-ipc';
import { registerAudioBlockHandlers } from 'src/electron-main/ipc/handlers/workspace/documents/markdown_document/audio-block-ipc';
import { registerBlockHistoryHandlers } from 'src/electron-main/ipc/handlers/workspace/documents/markdown_document/block-history-ipc';
import { registerWebSearchConfigHandlers } from 'src/electron-main/ipc/handlers/web-search/web-search-ipc';
import { registerWebReadConfigHandlers } from 'src/electron-main/ipc/handlers/web-read/web-read-ipc';
import { registerPluginsHandlers } from 'src/electron-main/ipc/handlers/plugins/plugins-ipc';
import { registerConversationFileLinkHandlers } from 'src/electron-main/ipc/handlers/conversation-files/conversation-file-link-ipc';
import { registerRegisteredBackendPluginIpcHandlers } from '../../../plugin-registry/builtin';
import type { BackendRendererRequestRegistryPort } from '../definitions/backendRendererRequest';
import { createBackendRendererIpcStyleRegistrar } from './createBackendRendererIpcStyleRegistrar';
import { registerPluginInvokeRequest } from './registerPluginInvokeRequest';
import { registerDocumentHistoryRequests } from './registerDocumentHistoryRequests';
import { registerCommentAgentRunRequests } from './registerCommentAgentRunRequests';
import { registerDocumentCommentRequests } from './registerDocumentCommentRequests';
import { registerDocumentReferenceRequests } from './registerDocumentReferenceRequests';
import { registerMarkdownBlockExtractionRequests } from './registerMarkdownBlockExtractionRequests';
import { registerDocumentPreviewRequests } from './registerDocumentPreviewRequests';
import { registerConversationRunDocumentChangesRequests } from './registerConversationRunDocumentChangesRequests';
import { registerProjectOverviewRequests } from './registerProjectOverviewRequests';
import type {
  BackendRendererIntegrationPort,
  DesktopFileRevealPort,
} from '../../../desktop-capabilities';
import type { DistributionIdentity } from 'src/shared/distribution-identity';

/**
 * App Server 内注册数据库与插件请求；文件 reveal 只依赖窄 Desktop port，审批 sender 语义仍留在 Main。
 * 现有 handler 的物理目录仍在 electron-main 历史目录，但只依赖 App Host 的 Backend runtime owner。
 */
export async function registerCoreBackendRendererRequestHandlers(input: {
  readonly runtimeOwner: BackendRuntimeOwner;
  readonly registry: BackendRendererRequestRegistryPort;
  readonly credentialStorage: CredentialStoragePort;
  readonly rendererIntegration: BackendRendererIntegrationPort;
  readonly applicationVersion: string;
  readonly packaged: boolean;
  readonly distributionIdentity: DistributionIdentity;
  readonly fileReveal: DesktopFileRevealPort;
}): Promise<void> {
  const ipc = createBackendRendererIpcStyleRegistrar(input.registry);
  const database = input.runtimeOwner.getServices().databaseService;
  if (!database) throw new Error('DatabaseService unavailable for project handlers');
  registerProjectHandlers(
    () =>
      createProjectLifecycle(database.getDb(), {
        publish: event => input.rendererIntegration.publishWorkspaceMutation(event),
      }),
    () => createHostProjectLocalFolders(database.getDb()),
    ipc,
    input.runtimeOwner.getProjectDeletion(),
    getEnabledProjectTemplates,
    projectId => input.runtimeOwner.getScheduledTasks()?.refreshWatches(projectId),
  );
  registerWorkspaceHandlers(input.runtimeOwner, ipc);
  registerProjectTrashRequests(input.registry, database, {publish: event => input.rendererIntegration.publishWorkspaceMutation(event)});
  registerDocumentHistoryRequests(database, input.registry);
  registerDocumentCommentRequests(database, input.registry, { publish: event => input.rendererIntegration.publishWorkspaceMutation(event) });
  registerDocumentPreviewRequests(input.runtimeOwner, input.registry);
  registerDocumentReferenceRequests(input.runtimeOwner, input.registry);
  registerMarkdownBlockExtractionRequests(input.runtimeOwner, input.registry);
  registerAgentsHandlers(input.runtimeOwner, ipc);
  registerTodoHandlers(input.runtimeOwner, ipc);
  registerMarkdownDocumentHandlers(input.runtimeOwner, input.registry);
  registerAudioBlockHandlers(input.runtimeOwner, ipc);
  registerBlockHistoryHandlers(input.runtimeOwner, ipc);
  await registerWebSearchConfigHandlers(ipc, {
    credentialStorage: input.credentialStorage,
  });
  await registerWebReadConfigHandlers(ipc, {
    credentialStorage: input.credentialStorage,
  });
  registerConversationFileLinkHandlers({ ipc, fileReveal: input.fileReveal });
  registerConversationRunDocumentChangesRequests(input.runtimeOwner, input.registry);
  registerInboxRequests(createProjectInbox(createSqliteInbox(database.getDb()),
    signal => input.rendererIntegration.publishInboxChanged(signal)), input.registry);
  const tasks = input.runtimeOwner.getScheduledTasks();
  if (tasks) registerScheduledTaskRequests(tasks, input.registry);
  const commentAgentRuns = input.runtimeOwner.getCommentAgentRuns();
  if (!commentAgentRuns) throw new Error('Comment agent runs are not initialized');
  registerCommentAgentRunRequests(commentAgentRuns, input.registry);
  const conversationAttention = input.runtimeOwner.getConversationAttention();
  if (conversationAttention) registerConversationAttentionRequests(conversationAttention, input.registry);
  const revisionSettings = input.runtimeOwner.getMarkdownRevisionSettings();
  if (revisionSettings) registerMarkdownRevisionSettingsRequests(revisionSettings, input.registry);
  const customizations = input.runtimeOwner.getUserCustomizations();
  registerCustomAgentRequests(customizations.customAgents, input.registry);
  registerProjectOverviewRequests(database.getDb(), input.registry, workspaceSchemaWorker(database.getDb()));

  registerRegisteredBackendPluginIpcHandlers(input.runtimeOwner);
  registerPluginInvokeRequest(input.registry, () => database.getDb(), input.runtimeOwner.getClaimRevocationCancel());
  await registerPluginsHandlers({
    runtimeOwner: input.runtimeOwner,
    ipc,
    applicationVersion: input.applicationVersion,
    packaged: input.packaged,
    distributionIdentity: input.distributionIdentity,
    fileReveal: input.fileReveal,
    rendererIntegration: input.rendererIntegration,
  });
}

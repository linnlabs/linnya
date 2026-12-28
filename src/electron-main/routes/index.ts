import { createInboxRegistration } from 'src/app-hosts/linnya/application/inbox-automation';
import { createSqliteRegistrations } from 'src/app-hosts/linnya/adapters/persistence/inbox-automation/sqliteRegistrations';
import { createProjectInbox, InboxRequestError, type ProjectInbox } from 'src/app-hosts/linnya/application/inbox';
import { createSqliteInbox } from 'src/app-hosts/linnya/adapters/persistence/inbox/sqliteInbox';
import { InboxReceiveSchema } from '@app/schemas/inbox';
import { createGenerationReadinessReader } from 'src/app-hosts/linnya/application/plugin-generation/orchestration/readGenerationReadiness';
import { bindMarkdownDocumentReferenceCapabilities } from 'src/app-hosts/linnya/application/markdown-document-references';
import { clearDocumentReferenceMarkdownReader } from 'src/plugin-sdk/backend/documentReferences';
import { withActionActor } from 'src/domains/action-ledger';
import type { AuditControlPort } from 'src/domains/audit';
import { readSourceCheckoutIdentity } from 'src/shared/runtime-paths/functions/readSourceCheckoutIdentity';
import { realpathSync } from 'node:fs';
import { skillManagement } from 'src/features/skills';
import { createSkillManagementRouter } from 'src/features/skills/skillManagement.router';
import {
  bindMarkdownDocumentImageOwnership,
  createAvailableConversationImageAdmission,
  readDocumentImageAsset,
  registerAvailableConversationImageAdmission,
} from 'src/app-hosts/linnya/application/markdown-image-assets';
import type { CommandApprovalControlEndpointPort } from 'src/domains/commands';
import { createProviderModelDiscovery } from 'src/app-hosts/linnya/adapters/provider-model-discovery';
import { createProviderModelDiscoveryUseCase } from 'src/app-hosts/linnya/application/provider-model-discovery';
/**
 * @file src/electron-main/routes/index.ts
 *
 * @brief 路由聚合模块
 *
 * @description
 * 功能：聚合所有子路由模块，提供统一的路由配置接口
 * 输入：各种服务实例作为依赖
 * 输出：完整配置的Express应用实例
 * 副作用：将所有路由挂载到Express应用上
 */

import { json, type Application, type RequestHandler } from 'express';
import {
  findStartupCapabilityFailure,
  type StartupCapabilityFailure,
} from '../services/startup/startupCapabilityFailure';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { createOneShotGenerationRouter } from './oneShotGenerationRouter';
import { createWorkspaceOneShotGeneration } from 'src/app-hosts/linnya/application/one-shot-generation';
import { createModelRouter } from './modelRouter';
import { createProviderCatalogRouter } from './providerCatalogRouter';
import {
  createProviderOnboardingRouter,
  createCustomApiOnboardingRouter,
  createOllamaOnboardingRouter,
} from './modelOnboardingRouter';
import { createModelPickerRouter } from './modelPickerRouter';
import { createProviderAccountRouter } from './providerAccountRouter';
import { createTranscriptionRouter, LongAudioTranscriptionService } from '@transcription/index';
import { createStaticRouter } from './staticRouter';
import { createHealthRouter, type ServiceStatus } from './healthRouter';
import { createPluginMultipartUploadRouter } from './pluginMultipartUpload';
import { listRegisteredBackendPluginUploadPlugins } from '../../app-hosts/linnya/plugin-registry/builtin';
import { createHistoricalCitationSnapshotRouter } from './historicalCitationSnapshotRouter';
import { createProviderOutboundDebugRouter } from './providerOutboundDebugRouter';
import { createScheduledTaskClockDebugRouter } from './scheduledTaskClockDebugRouter';
import { createDesktopScheduledTaskClock } from 'src/app-hosts/linnya/adapters/scheduled-tasks/createDesktopScheduledTaskClock';
import ollamaRouter from './ollamaRouter';
import { GraphExecutor, ToolNode, UserNode, WaitUserNode } from '@linnlabs/linnkit/runtime-kernel';
import { createDefaultLlmNode } from '../../app-hosts/linnya/adapters/runtime-assembly/graphRuntimeFactory';
import { createConversationContextUsageReader } from '../../app-hosts/linnya/adapters/flow/context-usage/orchestration/createConversationContextUsageReader';
import { createUserCustomizations, type UserCustomizations } from 'src/app-hosts/linnya/application/user-customizations';
import { SqliteCheckpointer } from '../../app-hosts/linnya/adapters/persistence/checkpointer/sqlite.implementation';
import { SqliteTelemetryAdapter } from '../../app-hosts/linnya/adapters/telemetry/sqlite.implementation';
import { bootstrapAgentRuntimeSingletons } from '../services/agentRuntimeSingletons';
import { createRegisteredChildRunInvoker } from 'src/app-hosts/linnya/adapters/child-runs/registeredSubagentInvoker';
import { createLinnyaChildRunInvoker } from 'src/app-hosts/linnya/adapters/child-runs/childRunInvokerFactory';
import type { AgentToolEnvironment } from 'src/app-hosts/linnya/backend-runtime/definitions/agentToolEnvironment';
import { providerCatalog } from '@linnya/provider-catalog';
import { modelCatalog, ModelDiscoveryService } from 'src/domains/model-catalog';
import { providerConfigurationRegistry } from 'src/domains/provider-configuration';
import { modelPickerPreferencesRegistry } from 'src/domains/model-picker-preferences';
import { providerOnboardingRuntimeBindingRegistry } from 'src/app-hosts/linnya/adapters/inference';
import {
  createProviderOnboardingUseCase,
  createProviderModelSynchronizationLifecycle,
  type ProviderModelSynchronizationLifecycle,
} from 'src/app-hosts/linnya/application/provider-onboarding';
import { createMeteredTranscriptionPort } from 'src/app-hosts/linnya/adapters/transcription';
import { createCustomApiOnboardingUseCase } from 'src/app-hosts/linnya/application/custom-api-onboarding';
import { createConfiguredModelRemovalUseCase } from 'src/app-hosts/linnya/application/configured-model-removal';
import { createOllamaOnboardingUseCase } from 'src/app-hosts/linnya/application/ollama-onboarding';
import { createModelPickerUseCase } from 'src/app-hosts/linnya/application/model-picker';
import { createChatGptOAuthLoopbackPort } from 'src/app-hosts/linnya/adapters/oauth-loopback/orchestration/createChatGptOAuthLoopbackPort';
import {
  createProviderAccountAuthorizationUseCase,
  type ExternalAuthorizationBrowserPort,
} from 'src/app-hosts/linnya/application/provider-account-authorization';
import { createProviderAccountModelProjection } from 'src/app-hosts/linnya/application/provider-account-model-projection';
import type { BackendBootstrapFacts } from 'src/app-hosts/linnya/backend-runtime';
import {
  CHATGPT_PROVIDER_ACCOUNT_ID,
  CHATGPT_PROVIDER_CONNECTION_DEFINITION_ID,
  createChatGptAccountModelDiscovery,
  createChatGptOAuthTokenClient,
  providerAccountRegistry,
  providerAccountRequestCredentialResolver,
} from 'src/domains/provider-account';

/**
 * EngineState checkpoint 在 SQLite 里的保留窗口。
 * 默认 30 天；超过后启动时被 SqliteCheckpointer.purgeStale 清掉
 * （pending tool call 的行不动，避免误删真在等用户恢复的 case）。
 */
const ENGINE_CHECKPOINT_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Telemetry 事件在 SQLite 里的保留窗口。
 * 默认 7 天——telemetry 是事后排查 debug 用，老数据无价值；
 * 写入频率比 checkpoint 高得多（每节点/每 tool/每 LLM 调用都一行），
 * 短窗口避免 engine_telemetry 表膨胀过快。
 */
const TELEMETRY_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

// 🔥 新模块化架构导入
import { SQLiteEventStore } from '../../app-hosts/linnya/adapters/persistence/event-store';
import { createSqliteUiMessagesReader } from '../../app-hosts/linnya/adapters/persistence/event-store/ui-projection/sqliteUiMessagesReader';
import { HistoryService } from '../../features/conversation/history/history.service';
import { createConversationClientNoticeRouter } from '../../features/conversation/client-notices/clientNoticeRouter';
import { createSqliteClientNoticeAdmission } from '../../app-hosts/linnya/adapters/persistence/conversation-client-notices/sqliteClientNoticeAdmission';
import { SqliteUiProjectionApplier } from '../../app-hosts/linnya/adapters/persistence/event-store/ui-projection/sqliteApplier';
import { createHistoryRouter } from '../../features/conversation/history/history.router';
import { createConversationActivityRouter } from '../../features/conversation/activity/conversationActivityRouter';
import {
  createFlowHistoryAccessPort,
  HistoryHandlerService,
} from '../../app-hosts/linnya/adapters/flow/flow.history-handler.service';
import { AgentRunnerService } from '../../app-hosts/linnya/adapters/flow/flow.agent-runner.service';
import { FlowOrchestrator } from '../../app-hosts/linnya/adapters/flow/flow.orchestrator';
import { createProjectMetadataReader } from '../../app-hosts/linnya/adapters/flow/orchestration/createProjectMetadataReader';
import { createHostProjectLocalFolders } from '../../app-hosts/linnya/adapters/project-local-folder';
import { PendingUserInputRegistry } from 'src/app-hosts/linnya/adapters/flow/pending-user-inputs/pendingUserInputRegistry';
import { pendingInboxNotifications } from 'src/app-hosts/linnya/adapters/persistence/inbox/notifications';
import { createConversationDelegationRuntime, type ConversationDelegationRuntime } from 'src/app-hosts/linnya/adapters/conversation-delegation';
import { createConversationDeliveryStore, subscribeConversationDeliveries } from 'src/app-hosts/linnya/adapters/persistence/conversation-delivery';
import { createClaimRevocationNoticeStore } from 'src/app-hosts/linnya/adapters/persistence/claim-revocation-notices';
import type { CancelClaimRevocationRun } from 'src/app-hosts/linnya/application/semantic-records/orchestration/recordClaimRevocationEvent';
import {
  createForegroundAgentRunActivity,
  type ForegroundAgentRunActivityPort,
} from '../../app-hosts/linnya/adapters/flow/interactive-run/orchestration/foregroundAgentRunActivity';
import { createConversationFlowRouter } from '../../app-hosts/linnya/adapters/flow/flow.router';
import { createConversationFileImageRouter } from './conversationFileImageRouter';
import { createConversationImageAttachmentRouter } from './conversationImageAttachmentRouter';
import { createWorkspaceImagePreviewRouter } from './workspaceImagePreviewRouter';
import {
  createConversationPersistencePort,
  createFlowConversationAdmissionPort,
  EventPersistenceCoordinator,
} from '../../app-hosts/linnya/adapters/flow/flow.persistence';
import {
  defaultObservationPreviewPort,
  defaultToolRuntimePort,
} from '../../app-hosts/linnya/adapters/tools/defaultPorts';
import {
  createConversationFileLinkRuntime,
  type ConversationFileLinkRuntimePort,
  registerConversationFileLinkRuntime,
} from '../../app-hosts/linnya/application/file-link';

// 导入服务类型
import { TranscriptionService } from '@transcription/index';
import { getLogger } from '../../shared/logger';
import { getDatabaseService } from '../services/database';
import {
  getAppDataPath,
  getConversationArtifactsV1Path,
  getConversationToolOutputBlobsDir,
  getWorkspaceRoot,
} from 'src/shared/utils/pathManager';
import { createConversationImageIngress } from 'src/features/conversation/attachments/features/image-ingress';
import type { ConversationImageIngressPort } from 'src/features/conversation/attachments/features/image-ingress';
import { createConversationAttachmentStoragePaths } from 'src/features/conversation/attachments/shared/storage-paths';
import { createWorkspaceLlmImageResolver } from 'src/features/workspace/assets/features/llm-image-resolution';
import { createWorkspaceImagePreview } from 'src/features/workspace/assets/features/image-preview';
import type { WorkspaceImagePreviewPort } from 'src/features/workspace/assets/features/image-preview';
import { createWorkspaceVerifiedImageLoader } from 'src/features/workspace/assets/shared/verified-image';
import { createWorkspaceToolModelInputResolver } from 'src/features/workspace/assets/features/tool-model-input';
import { createInMemoryToolResultAssetClaimRegistry } from 'src/domains/assets/features/tool-result-claims';
import { createManagedImageIngress } from 'src/domains/assets/features/managed-image-ingress';
import { readManagedImageStoreBinding } from 'src/domains/assets/features/managed-image-store-binding';
import { createSqliteLocalImageAssetLedger } from 'src/domains/assets/features/local-image-registration';
import { createEventStoreCommandExecutionAuditPort } from 'src/app-hosts/linnya/adapters/persistence/command-execution-audit';
import { createEventStoreExecutionAuditEventPort } from 'src/app-hosts/linnya/adapters/persistence/execution-audit-events';
import { createNodePhysicalFileReader } from 'src/app-hosts/linnya/adapters/file-read';
import { createWorkspaceAssetIdentityResolver } from 'src/features/workspace/assets/functions/createWorkspaceAssetIdentityResolver';
import { FlowIncomingEventPreparer } from 'src/app-hosts/linnya/adapters/flow/incoming-events/orchestration/prepareFlowIncomingEventBatch';
import { LINNYA_FLOW_IMAGE_INGRESS_POLICY } from 'src/app-hosts/linnya/adapters/flow/incoming-events/definitions/flowImageIngressPolicy';
import {
  createWorkspaceLlmInputMaterializer,
  defaultImageInputProcessingProfileRegistry,
} from 'src/app-hosts/linnya/adapters/llm-input-materialization';
import type {
  CommandAppOwnerLifecyclePort,
  CommandProductionScope,
} from 'src/app-hosts/linnya/adapters/commands/production-runtime';
import { projectCommandAgentRuntimes } from 'src/app-hosts/linnya/adapters/commands/production-runtime';
import {
  completeConversationRuntimeInitialization,
  ConversationRuntimeInitializationError,
  type ConversationExecutionRuntimeFactoryPort,
  type SandboxAppOwnerLifecyclePort,
  type SandboxProductionScope,
} from 'src/app-hosts/linnya/application/conversation-runtime';
import { installDefaultSandboxRunner } from 'src/features/sandbox';
import { createConversationRouteLifecycle } from './orchestration/createConversationRouteLifecycle';
import {
  CONVERSATION_WORK_DIRECTORY_CONTENT_DIRECTORY,
  CONVERSATION_WORK_DIRECTORY_NAMESPACE,
} from 'src/domains/conversation-files';
import {
  createStorageSpaceUseCase,
  type StorageSpaceUseCasePort,
} from 'src/app-hosts/linnya/application/storage-space';
import { createLocalManagedStorageInventoryPort } from 'src/infra/adapters/storage-space/local-inventory';
import { createStorageSpaceRouter } from 'src/features/storage-space/storageSpace.router';
import { createProjectConversationsRouter } from 'src/features/project-conversations/projectConversations.router';
import { createConversationActivityPorts, createRunExternalSenderReader } from 'src/app-hosts/linnya/adapters/persistence/run-registry';
import { subscribeRunActivity } from 'src/app-hosts/linnya/adapters/persistence/run-activity-signal';
import { connectConversationActivityChanges, listConversationActivities } from 'src/app-hosts/linnya/application/conversation-activity';
import { createWorkbenchBatches, type WorkbenchBatches } from 'src/app-hosts/linnya/application/workbench';
import { createWorkbenchRouter } from '../../features/workbench/workbenchRouter';
import { connectWorkbenchSources, createWorkbenchPorts } from 'src/app-hosts/linnya/adapters/workbench';
import {
  connectConversationAttention,
  createConversationAttentionVisibilityTracker,
  type ConversationAttentionControl,
} from 'src/app-hosts/linnya/application/conversation-attention';
import {
  createConversationAttentionFactsAdapter,
  createConversationAttentionSettings,
} from 'src/app-hosts/linnya/adapters/conversation-attention';
import {
  createProjectConversationStorageMeasurer,
  type ProjectConversationStorageMeasurer,
} from 'src/app-hosts/linnya/application/project-conversations';
import { CONVERSATION_CONTROL_BRIDGE_PATH, ONE_SHOT_GENERATION_PATH, type ConversationNextRequest } from '@app/schemas';
import type {
  ConversationControlUseCase,
  ExternalCommandApprovalPort,
} from 'src/app-hosts/linnya/application/conversation-control';
import { createProjectLifecycle } from 'src/domains/projects';
import {
  createProjectDeletionUseCase,
  type ProjectDeletionUseCasePort,
} from 'src/app-hosts/linnya/application/project-deletion';
import type { DesktopAttention } from 'src/app-hosts/linnya/desktop-capabilities/features/conversation-attention-notification-rpc';
import { createMarkdownRevisionSettings, type MarkdownRevisionSettingsPort } from 'src/app-hosts/linnya/adapters/document-file-write/createMarkdownRevisionSettings';
import type { ScheduledTaskNotification } from '@app/schemas/scheduled-tasks';
import type { CommentAgentRuns } from 'src/app-hosts/linnya/application/comment-agent-runs';
import { createWorkspaceCommentAgentRuns } from 'src/app-hosts/linnya/adapters/comment-agent-runs/createWorkspaceCommentAgentRuns';
import type { SubscribeWorkspaceMutations } from 'src/features/workspace/functions/observeWorkspaceMutations';
import type { ConversationDecisions } from 'src/app-hosts/linnya/application/conversation-decisions';
import { createConversationDecisionRuntime } from 'src/app-hosts/linnya/adapters/conversation-decisions';
import { subscribeConversationDecisions } from 'src/app-hosts/linnya/adapters/persistence/conversation-decisions';
import { createConversationDecisionRouter } from 'src/features/conversation/decisions/conversationDecisionRouter';
import { createScheduledTasks, type ScheduledTasks, type ScheduledTaskSchedulerLifecycle } from 'src/app-hosts/linnya/application/scheduled-tasks';
import { createSqliteScheduledTasks } from 'src/app-hosts/linnya/adapters/persistence/scheduled-tasks/sqliteScheduledTasks';
import { createScheduledTaskExecution } from 'src/app-hosts/linnya/adapters/scheduled-tasks/createScheduledTaskExecution';
import { createNodeFolderWatchPort } from 'src/app-hosts/linnya/adapters/scheduled-tasks/createNodeFolderWatchPort';
import { createScheduledTaskSettings } from 'src/app-hosts/linnya/adapters/scheduled-tasks/createScheduledTaskSettings';
import { createScheduledTaskUsage } from 'src/app-hosts/linnya/adapters/scheduled-tasks/createScheduledTaskUsage';
import { createChatModelAvailability } from 'src/app-hosts/linnya/adapters/chat-model-availability/createChatModelAvailability';
import { createSqliteProjectDeletionCatalog } from 'src/app-hosts/linnya/adapters/persistence/project-deletion';
import {
  selectRunRecoveryRetention,
  releaseTerminalRunRecovery,
} from 'src/app-hosts/linnya/application/run-resumption';
import type { BackendRendererIntegrationPort } from 'src/app-hosts/linnya/desktop-capabilities';
import {
  createConversationControlBridgeRouter,
  createLinnyaConversationControlUseCase,
} from 'src/app-hosts/linnya/adapters/conversation-control-bridge';

const logger = getLogger('RouteConfig');

/** 模型能力没有启动时，这些入口统一说明原因；Provider 目录是随包静态数据，照常可读。 */
const MODEL_CAPABILITY_ROUTE_PATHS = Object.freeze([
  '/api/v1/models',
  '/api/v1/model-picker',
  '/api/v1/provider-accounts',
  '/api/v1/provider-onboarding',
  '/api/v1/custom-api-onboarding',
  '/api/v1/ollama-onboarding',
]);

function respondCapabilityUnavailable(message: string): RequestHandler {
  return (_request, response) => {
    response.status(503).json({ error: message });
  };
}

/**
 * 路由配置依赖接口
 */
export interface RouteDependencies {
  readonly notifyScheduledTask?: (event: ScheduledTaskNotification) => Promise<void>;
  readonly notifyConversationAttention?: (event: DesktopAttention) => Promise<void>;
  readonly readScheduledTaskTimezone?: () => Promise<string>;
  readonly scheduledTaskSchedulerLifecycleRegistration?: {
    register(tasks: ScheduledTasks, lifecycle: ScheduledTaskSchedulerLifecycle): void;
  };
  readonly registerInbox: (inbox: ProjectInbox, stop: () => void) => void;
  readonly commentAgentRunsRegistration: {
    register(runs: CommentAgentRuns, subscribe: (listener: () => void) => () => void): void;
  };
  readonly subscribeWorkspaceMutations: SubscribeWorkspaceMutations;
  readonly conversationAttentionRegistration?: {
    register(control: ConversationAttentionControl): void;
  };
  readonly registerMarkdownRevisionSettings?: (settings: MarkdownRevisionSettingsPort) => void;
  readonly projectDeletionRegistration: { register(deletion: ProjectDeletionUseCasePort): void };
  readonly registerDelegations: (runtime: ConversationDelegationRuntime) => void;
  readonly registerClaimRevocationCancel: (cancel: CancelClaimRevocationRun) => void;
  readonly agentToolEnvironment?: AgentToolEnvironment;
  readonly commandApprovalControl: CommandApprovalControlEndpointPort;
  readonly externalCommandApproval: ExternalCommandApprovalPort;
  transcriptionService?: TranscriptionService;
  /** 本次启动停掉的能力；对应入口返回不可用和原因，其余路由照常挂载。 */
  readonly startupCapabilityFailures: readonly StartupCapabilityFailure[];
  readonly backendBootstrap: BackendBootstrapFacts;
  readonly externalAuthorizationBrowser: ExternalAuthorizationBrowserPort;
  readonly rendererIntegration: BackendRendererIntegrationPort;
  readonly conversationExecutionRuntimeFactory: ConversationExecutionRuntimeFactoryPort;
  readonly commandOwnerLifecycleRegistration: {
    register(lifecycle: CommandAppOwnerLifecyclePort): void;
  };
  readonly sandboxOwnerLifecycleRegistration: {
    register(lifecycle: SandboxAppOwnerLifecyclePort): void;
  };
  readonly providerModelSynchronizationLifecycleRegistration: {
    register(lifecycle: ProviderModelSynchronizationLifecycle): void;
  };
  /** 会话路由挂载后注册，供 App 更新前读取并暂停执行中的前台 Agent run。 */
  readonly agentRunActivityRegistration: {
    register(activity: ForegroundAgentRunActivityPort): void;
  };
  readonly userCustomizationsRegistration: {
    register(services: UserCustomizations): void;
  };
  // chatService 已移除，使用新的统一架构
}

export interface RouteConfigurationResult {
  conversationRoutesMounted: boolean;
  conversationControlBridgeMounted: boolean;
  conversationInitError?: string;
}

export interface RouteHostContext {
  readonly conversationControl: {
    readonly appInstanceId: string;
  };
}

function formatRouteInitError(error: unknown): string {
  if (error instanceof Error) {
    return `${error.name}: ${error.message}`;
  }

  if (typeof error === 'string') {
    return error;
  }

  return 'unknown_error';
}

/**
 * 配置所有路由
 *
 * @description
 * 功能：将所有子路由模块挂载到Express应用实例上
 * 输入：Express应用实例和服务依赖
 * 输出：路由配置结果（用于启动日志与健康检查）
 * 副作用：在应用实例上挂载所有路由
 *
 * @param app Express应用实例
 * @param dependencies 服务依赖对象
 */
export async function configureRoutes(
  app: Application,
  dependencies: RouteDependencies,
  hostContext: RouteHostContext
): Promise<RouteConfigurationResult> {
  logger.info('🚦 开始配置路由...');
  logger.info('🚀 使用新对话流程架构');

  let conversationRoutesMounted = false;
  let conversationControlBridgeMounted = false;
  let conversationInitErrorMessage: string | undefined;

  // 获取服务状态的函数
  const getServiceStatus = (): ServiceStatus => ({
    knowledgeBase: listRegisteredBackendPluginUploadPlugins().length > 0,
    chat: conversationRoutesMounted,
    transcription: !!dependencies.transcriptionService,
    agent: conversationRoutesMounted,
  });

  // ==================== 核心服务路由 ====================

  // 健康检查路由
  app.use('/api/v1', (_request, _response, next) => withActionActor({ kind: 'user' }, next));
  app.use(CONVERSATION_CONTROL_BRIDGE_PATH, (_request, _response, next) =>
    withActionActor({ kind: 'external' }, next)
  );
  app.use('/health', createHealthRouter(getServiceStatus));
  logger.info('✅ 健康检查路由已挂载: /health');

  // 模型管理路由
  app.use('/api/v1/skills', createSkillManagementRouter(skillManagement));
  app.use('/api/v1/providers', createProviderCatalogRouter());
  logger.info('✅ Provider Catalog 路由已挂载: /api/v1/providers');
  const modelsFailure = findStartupCapabilityFailure(
    dependencies.startupCapabilityFailures,
    'models'
  );
  const userConfigurationIssue = modelCatalog.getUserConfigurationIssue();
  if (modelsFailure) {
    // 注册表没有加载成功：不做启动刷新，也不让任何入口读写半加载的配置。
    const unavailable = respondCapabilityUnavailable(
      `模型相关功能暂不可用：${modelsFailure.message}。重新启动 Linnya 后将自动重试。`
    );
    for (const routePath of MODEL_CAPABILITY_ROUTE_PATHS) app.use(routePath, unavailable);
    logger.warn('⚠️ 模型配置没有加载成功，模型相关入口返回不可用');
  } else if (userConfigurationIssue) {
    const unavailable: RequestHandler = (_request, response) => {
      response.status(503).json({ code: 'model_catalog.user_configuration_unavailable', message: userConfigurationIssue });
    };
    // 账号状态与解绑只访问独立账号存储；新授权还会同步用户目录。
    app.post('/api/v1/provider-accounts/chatgpt/authorize', unavailable);
    app.use(['/api/v1/provider-onboarding', '/api/v1/custom-api-onboarding', '/api/v1/ollama-onboarding'], unavailable);
    // 管理与选择器共用模型列表；只让这两个读入口继续访问已准入来源。
    app.use(['/api/v1/models', '/api/v1/model-picker'], (request, response, next) => {
      if ((request.method === 'GET' || request.method === 'HEAD') && request.path === '/') return next();
      response.status(503).json({ error: userConfigurationIssue, message: userConfigurationIssue });
    });
  }
  let delegations: ConversationDelegationRuntime | undefined;
  let scheduledTasks: ScheduledTasks | undefined;
  let workbenchBatches: WorkbenchBatches | undefined;
  let conversationDecisions: ConversationDecisions | undefined;
  const configuredModelRemoval = createConfiguredModelRemovalUseCase({
    modelCatalog,
    providerConfigurations: providerConfigurationRegistry,
    modelPickerPreferences: modelPickerPreferencesRegistry,
    idFactory: { create: randomUUID },
    countScheduledTasks: modelId => scheduledTasks?.countModels(new Set([modelId])) ?? 0,
    onModelRemoved: () => scheduledTasks?.publish(),
  });
  const chatGptAccountModels = createChatGptAccountModelDiscovery({
    credentials: providerAccountRequestCredentialResolver,
    fetchImplementation: fetch,
    applicationVersion: dependencies.backendBootstrap.applicationVersion,
  });
  const discoveredProviderModels = createProviderModelDiscoveryUseCase({
    catalog: providerCatalog,
    configurations: providerConfigurationRegistry,
    models: modelCatalog,
    bindings: providerOnboardingRuntimeBindingRegistry,
    discovery: createProviderModelDiscovery(),
  });
  const providerOnboardingUseCase = createProviderOnboardingUseCase({
    discoveredModels: discoveredProviderModels,
    providerCatalog,
    runtimeBindings: providerOnboardingRuntimeBindingRegistry,
    modelCatalog,
    providerConfigurations: providerConfigurationRegistry,
    providerAccounts: {
      findConnectedAccountId: providerConnectionDefinitionId =>
        providerAccountRegistry
          .list()
          .find(
            account =>
              account.provider_connection_definition_id === providerConnectionDefinitionId &&
              providerAccountRegistry.hasCredential(account.id)
          )?.id,
    },
    accountModels: {
      discoverModels: (providerConnectionDefinitionId, accountId, signal) => {
        if (providerConnectionDefinitionId !== CHATGPT_PROVIDER_CONNECTION_DEFINITION_ID) {
          throw new Error(`账号模型发现尚未注册 connection: ${providerConnectionDefinitionId}`);
        }
        return chatGptAccountModels.listModels(accountId, signal);
      },
    },
    modelRemoval: {
      remove: async modelConfigId => {
        await configuredModelRemoval.remove(modelConfigId);
      },
    },
    idFactory: { create: randomUUID },
  });
  for (const configuredProvider of modelsFailure || userConfigurationIssue ? [] : providerConfigurationRegistry.list()) {
    const catalogEntry = providerCatalog.getConnection(
      configuredProvider.provider_connection_definition_id
    );
    if (catalogEntry?.connection.model_discovery !== 'bundled') continue;
    // 已联网刷新保存的模型事实不能在重启时被旧安装包目录覆盖。
    if (discoveredProviderModels.supports(configuredProvider.provider_connection_definition_id))
      continue;
    try {
      await providerOnboardingUseCase.refreshRegisteredProviderModels(
        configuredProvider.provider_connection_definition_id
      );
    } catch (error: unknown) {
      logger.warn('bundled Provider 已注册模型启动刷新失败', {
        provider_connection_definition_id: configuredProvider.provider_connection_definition_id,
        failure_type: error instanceof Error ? error.name : 'unknown',
      });
    }
  }
  const providerAccountModels = createProviderAccountModelProjection({
    modelCatalog,
    runtimeBindings: providerOnboardingRuntimeBindingRegistry,
  });
  const connectedChatGpt =
    !modelsFailure && providerAccountRegistry.hasCredential(CHATGPT_PROVIDER_ACCOUNT_ID);
  if (connectedChatGpt) {
    providerAccountModels.synchronize(
      CHATGPT_PROVIDER_CONNECTION_DEFINITION_ID,
      CHATGPT_PROVIDER_ACCOUNT_ID
    );
  }
  // 本地恢复是 ready 前置；远端刷新由 App owner 在路由完成后启动并负责退出收口。
  const providerModelSynchronization = createProviderModelSynchronizationLifecycle({
    publishModelsChanged: () => dependencies.rendererIntegration.publishModelsChanged(),
    subscribeToUserCatalogChanges: listener => modelCatalog.onUserModelCatalogChanged(() => listener()),
    startupConnectionIds: connectedChatGpt && !userConfigurationIssue ? [CHATGPT_PROVIDER_CONNECTION_DEFINITION_ID] : [],
    synchronize: async (connectionId, signal) => {
      if (discoveredProviderModels.supports(connectionId)) {
        await discoveredProviderModels.refresh(connectionId, signal);
        signal.throwIfAborted();
        await providerOnboardingUseCase.refreshRegisteredProviderModels(connectionId, signal);
      } else {
        await providerOnboardingUseCase.synchronizeConnectedProviderModels(connectionId, signal);
      }
    },
  });
  dependencies.providerModelSynchronizationLifecycleRegistration.register(
    providerModelSynchronization
  );
  const providerAccountAuthorization = createProviderAccountAuthorizationUseCase({
    accounts: providerAccountRegistry,
    chatGptTokens: createChatGptOAuthTokenClient(),
    loopback: createChatGptOAuthLoopbackPort(),
    browser: dependencies.externalAuthorizationBrowser,
    providerModels: providerModelSynchronization,
    accountModels: providerAccountModels,
  });
  app.use('/api/v1/provider-accounts', createProviderAccountRouter(providerAccountAuthorization));
  logger.info('✅ Provider account 路由已挂载: /api/v1/provider-accounts');
  app.use('/api/v1/provider-onboarding', createProviderOnboardingRouter(providerOnboardingUseCase));
  logger.info('✅ Provider onboarding 路由已挂载: /api/v1/provider-onboarding');
  const customApiOnboardingUseCase = createCustomApiOnboardingUseCase({
    readDb: () => getDatabaseService().getDb(),
    modelCatalog,
    modelDiscovery: new ModelDiscoveryService(),
    providerMembership: providerConfigurationRegistry,
    modelPickerPreferences: modelPickerPreferencesRegistry,
    idFactory: { create: randomUUID },
  });
  app.use(
    '/api/v1/custom-api-onboarding',
    createCustomApiOnboardingRouter(customApiOnboardingUseCase)
  );
  logger.info('✅ Custom API onboarding 路由已挂载: /api/v1/custom-api-onboarding');
  const ollamaOnboardingUseCase = createOllamaOnboardingUseCase({
    providerCatalog,
    modelCatalog,
    providerConfigurations: providerConfigurationRegistry,
    idFactory: { create: randomUUID },
  });
  app.use('/api/v1/ollama-onboarding', createOllamaOnboardingRouter(ollamaOnboardingUseCase));
  logger.info('✅ Ollama onboarding 路由已挂载: /api/v1/ollama-onboarding');
  app.use('/api/v1/models', createModelRouter(configuredModelRemoval, modelsFailure ? null : createGenerationReadinessReader(modelCatalog, providerAccountRegistry)));
  logger.info('✅ 模型管理路由已挂载: /api/v1/models');
  const modelPickerUseCase = createModelPickerUseCase({
    discoveredModels: discoveredProviderModels,
    providerModelRefresh: {
      supports: connectionId =>
        discoveredProviderModels.supports(connectionId) ||
        providerCatalog.getConnection(connectionId)?.connection.model_discovery ===
          'account_catalog',
      refresh: connectionId =>
        providerModelSynchronization.synchronizeConnectedProviderModels(connectionId),
    },
    providerCatalog,
    providerConfigurations: providerConfigurationRegistry,
    modelCatalog,
    preferences: modelPickerPreferencesRegistry,
    providerAccounts: providerAccountRegistry,
    providerModelActivation: providerOnboardingUseCase,
    providerModelRepair: providerOnboardingUseCase,
  });
  app.use('/api/v1/model-picker', createModelPickerRouter(modelPickerUseCase));
  logger.info('✅ 模型选择器路由已挂载: /api/v1/model-picker');

  // 静态文件路由
  app.use('/static', createStaticRouter());
  logger.info('✅ 静态文件路由已挂载: /static');

  // ==================== 业务服务路由 ====================

  // 转录服务路由
  if (dependencies.transcriptionService) {
    app.use(
      '/api/v1/transcription',
      createTranscriptionRouter(
        dependencies.transcriptionService,
        dependencies.rendererIntegration.publishTranscriptionProgress,
        new LongAudioTranscriptionService(createMeteredTranscriptionPort(getDatabaseService().getDb()))
      )
    );
    logger.info('✅ 转录服务路由已挂载: /api/v1/transcription');
  } else {
    logger.warn('⚠️ 转录服务未初始化，跳过路由挂载');
  }

  // 历史引用先于活知识库路由挂载，停用时仍然可以回放与下载。
  app.use('/api/v1/knowledge-base', createHistoricalCitationSnapshotRouter());

  app.use('/api/v1/plugins', createPluginMultipartUploadRouter());

  // Provider outbound 快照只在开发环境暴露，且路由只持有只读 diagnostics port。
  if (dependencies.backendBootstrap.exposeProviderOutboundDebugRoutes) {
    app.use('/api/v1/debug/provider-outbound', createProviderOutboundDebugRouter());
    logger.info('✅ Provider 调试路由已挂载: /api/v1/debug/provider-outbound/latest-attempt');
  } else {
    logger.info('ℹ️ 生产环境下未挂载 Provider outbound 调试路由');
  }

  // ==================== 会话服务路由（新模块化架构） ====================

  let flowOrchestrator: FlowOrchestrator | null = null;
  let agentRunActivity: ForegroundAgentRunActivityPort | null = null;
  let historyService: HistoryService | null = null;
  let imageIngress: ConversationImageIngressPort | null = null;
  let imagePreview: WorkspaceImagePreviewPort | null = null;
  let documentImagePreview: WorkspaceImagePreviewPort | null = null;
  let fileLinkRuntime: ConversationFileLinkRuntimePort | null = null;
  let commandProductionScope: CommandProductionScope | null = null;
  let sandboxProductionScope: SandboxProductionScope | null = null;
  let storageSpaceUseCase: StorageSpaceUseCasePort | null = null;
  let projectConversationMeasurer: ProjectConversationStorageMeasurer | null = null;
  let conversationControlUseCase: ConversationControlUseCase | null = null;
  let auditControl: AuditControlPort | null = null;
  // 桌面、收件命令和计划脚本共享同一个入口；只有接收端就绪后才领取已登记的工作。
  const inboxDb = getDatabaseService().getDb();
  const originals = createSqliteInbox(inboxDb);
  const registration = createInboxRegistration(createSqliteRegistrations(inboxDb), originals,
    project_id => dependencies.rendererIntegration.publishInboxChanged({ project_id, registration: true }),
    error => logger.error('来件登记中断，重启后按原批次核对', { error }));
  const inbox = createProjectInbox(originals, signal => dependencies.rendererIntegration.publishInboxChanged(signal), registration);
  dependencies.registerInbox(inbox, registration.stop);
  let conversationInitError: unknown = null;

  try {
    logger.info('🔧 初始化会话服务...');
    // 知识库本次没有启动时会话照常可用；知识库工具在调用时说明不可用。

    // B1（linnkit Phase D 后续）: Checkpointer 改用 SQLite 实现，
    // EngineState 落 workspace.sqlite 的 engine_checkpoints 表，
    // 取代之前的进程级 in-memory（重启即丢）。
    logger.info('[诊断] 即将调用 getDatabaseService()');
    const dbService = getDatabaseService();
    logger.info('[诊断] 即将调用 dbService.getDb()');
    const db = dbService.getDb();
    const userCustomizations = createUserCustomizations(db, {
      publishCustomAgentsChanged: () => {
        dependencies.rendererIntegration.publishCustomAgentsChanged();
        // 定时任务可能引用这个用户 Agent；删除、恢复或改模型后打开的定时任务页要重读。
        dependencies.rendererIntegration.publishScheduledTasksChanged();
      },
    });
    dependencies.userCustomizationsRegistration.register(userCustomizations);
    app.use(createOneShotGenerationRouter(createWorkspaceOneShotGeneration(db, modelsFailure ? null : undefined)));
    bindMarkdownDocumentImageOwnership(db);
    bindMarkdownDocumentReferenceCapabilities(db);
    const workspaceRoot = getWorkspaceRoot();
    const appDataRoot = getAppDataPath();
    const { storeId: managedImageStoreId } = readManagedImageStoreBinding(db);
    const attachmentPaths = createConversationAttachmentStoragePaths(
      appDataRoot,
      managedImageStoreId
    );
    const verifiedImageLoader = createWorkspaceVerifiedImageLoader({
      db,
      storage: { appDataRoot, contentRoot: attachmentPaths.contentRoot },
      maxImagePixels: LINNYA_FLOW_IMAGE_INGRESS_POLICY.maxImagePixels,
    });
    imagePreview = createWorkspaceImagePreview({ verifiedImageLoader });
    documentImagePreview = {
      readImage: assetId => readDocumentImageAsset({ db, loader: verifiedImageLoader, assetId }),
    };
    const llmInputMaterializer = createWorkspaceLlmInputMaterializer({
      profileRegistry: defaultImageInputProcessingProfileRegistry,
      workspaceResolver: createWorkspaceLlmImageResolver({
        verifiedImageLoader,
      }),
    });
    const toolResultAssetClaims = createInMemoryToolResultAssetClaimRegistry();
    const managedImageIngress = createManagedImageIngress({
      appDataRoot,
      storeId: managedImageStoreId,
      maxImageBytes: LINNYA_FLOW_IMAGE_INGRESS_POLICY.maxImageBytes,
      maxImagePixels: LINNYA_FLOW_IMAGE_INGRESS_POLICY.maxImagePixels,
      ledger: createSqliteLocalImageAssetLedger({ db }),
    });
    const toolModelInputResolver = createWorkspaceToolModelInputResolver({
      db,
      verifiedImageLoader,
      toolResultClaims: toolResultAssetClaims,
    });
    const checkpointer = new SqliteCheckpointer(db);
    const conversationEventStore = new SQLiteEventStore(db, true);
    const { runtime: agentRuntime, recoveredRuns } = await bootstrapAgentRuntimeSingletons({
      db,
      inboxChanged: project_id => dependencies.rendererIntegration.publishInboxChanged({ project_id }),
      eventStore: conversationEventStore,
      packaged: dependencies.backendBootstrap.packaged,
      llmInputMaterializer,
      toolModelInputResolver,
    });
    auditControl = agentRuntime.audit;
    if (recoveredRuns.length > 0) {
      logger.warn('[RunSupervisor] 启动恢复已收口遗留的活跃 run', {
        recoveredCount: recoveredRuns.length,
        runIds: recoveredRuns.map(run => run.runId),
        errorCode: 'RUN_ABANDONED',
      });
    }
    const auditPort = agentRuntime.auditPort;
    const runDescriptors = agentRuntime.runDescriptors;
    const executionCheckpoints = agentRuntime.executionCheckpoints;
    if (!runDescriptors || !executionCheckpoints)
      throw new Error('Production run recovery scope is incomplete');
    logger.info('[诊断] new SQLiteEventStore(db) 调用已成功返回');

    // C1：启动时跑一次 GC，清理 30 天以上、无 pending tool call 的旧 checkpoint
    // 避免 engine_checkpoints 表随对话累计无限增长
    try {
      const purged = checkpointer.purgeStale({
        olderThanMs: ENGINE_CHECKPOINT_RETENTION_MS,
        protectedCheckpointKeys: selectRunRecoveryRetention(
          (await agentRuntime.supervisor.list({})).runs
        ).checkpointKeys,
      });
      if (purged > 0) {
        logger.info(`[Checkpointer] 启动 GC：清理了 ${purged} 条 30+ 天旧 EngineState`);
      }
    } catch (gcErr) {
      logger.warn('[Checkpointer] 启动 GC 失败（不阻塞启动）', gcErr);
    }

    // B2-host: TelemetryPort 的宿主实现（SQLite + logger 双 sink）
    // - SQLite: workspace.sqlite/engine_telemetry 表（结构化、可查询、可聚合）
    // - logger: 控制台/日志文件实时输出，方便开发时跟事件流
    const telemetryPort = new SqliteTelemetryAdapter(
      db,
      logger,
      agentRuntime.costCollector
    );

    // 启动时跑一次 telemetry GC，清理 7 天以上的旧事件
    try {
      const purgedTelemetry = telemetryPort.purgeStale({
        olderThanMs: TELEMETRY_RETENTION_MS,
      });
      if (purgedTelemetry > 0) {
        logger.info(`[Telemetry] 启动 GC：清理了 ${purgedTelemetry} 条 7+ 天旧 telemetry 事件`);
      }
    } catch (gcErr) {
      logger.warn('[Telemetry] 启动 GC 失败（不阻塞启动）', gcErr);
    }

    // 启动时清掉超过恢复窗口的已删除自定义 Agent，删除提示词与版本历史。
    try {
      const purgedCustomAgents = userCustomizations.customAgents.purgeExpired(Date.now());
      if (purgedCustomAgents.length > 0) {
        logger.info(
          `[CustomAgents] 启动清理：清除了 ${purgedCustomAgents.length} 个超过 30 天的已删除自定义 Agent`
        );
      }
    } catch (gcErr) {
      logger.warn('[CustomAgents] 启动清理失败（不阻塞启动）', gcErr);
    }

    // 🔥 初始化 GraphExecutor（注入 telemetryPort 以便 graph_node 事件落库）
    const executor = new GraphExecutor(checkpointer, {
      telemetryPort,
      executionCheckpointPort: executionCheckpoints,
    });

    // 注册所有图节点（统一走静态 ESM import，避免 runtime require 字符串
    // 躲过 codemod / boundary guard 的静态分析）
    executor.registerNode(new UserNode());
    executor.registerNode(
      createDefaultLlmNode({
        toolRuntime: dependencies.agentToolEnvironment?.toolRuntime,
        toolManager: dependencies.agentToolEnvironment?.toolManager,
        telemetryPort,
        auditPort,
        llmInputMaterializer,
        // 模型开始流式输出 shell 工具调用时提前预热 1 个空白 runner 载体（不带任何请求或会话数据）。
        onToolCallStart: toolName => {
          if (toolName === 'shell') {
            commandProductionScope?.warmUpRunner?.();
          }
        },
      })
    );
    executor.registerNode(
      new ToolNode({
        toolRuntime: dependencies.agentToolEnvironment?.toolRuntime ?? defaultToolRuntimePort,
        observationPreview: defaultObservationPreviewPort,
        telemetryPort,
        auditPort,
        modelInputResolver: toolModelInputResolver,
      })
    );
    executor.registerNode(new WaitUserNode({ auditPort }));

    const flowHistory = createFlowHistoryAccessPort(conversationEventStore);
    const historyHandler = new HistoryHandlerService(flowHistory);
    // 这是当前 Backend App owner 的唯一 conversation lifecycle scope。Flow 与后续 History
    // 删除必须共享其中的 gate，私建第二个实例会重新打开 admission/cleanup 竞态窗口。
    const conversationLifecycle = createConversationRouteLifecycle({
      db,
      eventStore: conversationEventStore,
      storageRoot: appDataRoot,
      artifactsRoot: getConversationArtifactsV1Path(),
    });
    const physicalFileReader =
      dependencies.agentToolEnvironment?.physicalFileReader ?? createNodePhysicalFileReader();
    fileLinkRuntime = createConversationFileLinkRuntime({
      db,
      conversationWorkDirectoryAdmission: conversationLifecycle.workDirectoryAdmission,
      maxImagePixels: LINNYA_FLOW_IMAGE_INGRESS_POLICY.maxImagePixels,
    });
    registerConversationFileLinkRuntime(fileLinkRuntime);
    registerAvailableConversationImageAdmission(
      createAvailableConversationImageAdmission({
        db,
        conversationWorkDirectoryAdmission: conversationLifecycle.workDirectoryAdmission,
        physicalFileReader,
        managedImageIngress,
      })
    );
    const executionRuntime = await dependencies.conversationExecutionRuntimeFactory.create({
      inbox,
      db,
      readUserCustomizations: () => userCustomizations,
      conversationAdmission: conversationLifecycle.workDirectoryAdmission,
      readScheduledTasks: () => scheduledTasks,
      readWorkbenchBatches: () => workbenchBatches,
      readConversationDecisions: () => conversationDecisions,
      readDelegations: () => delegations?.commands,
      commandExecutionAudit: createEventStoreCommandExecutionAuditPort({
        auditPort,
        runs: agentRuntime.supervisor,
      }),
      appDataRoot,
      commandArtifactStorageRoot: getConversationArtifactsV1Path(),
      resolveToolOutputBlobsDirectory: ({ conversationId, instanceId }) =>
        getConversationToolOutputBlobsDir({
          conversationId,
          instanceId,
        }),
    });
    commandProductionScope = executionRuntime.command;
    sandboxProductionScope = executionRuntime.sandbox;
    const commandPermissionSettings = executionRuntime.commandPermissionSettings;
    const commandScope = commandProductionScope;
    const commandAgentRuntimes = projectCommandAgentRuntimes(commandScope);
    const persistenceCoordinator = new EventPersistenceCoordinator({
      persistencePort: createConversationPersistencePort(conversationEventStore),
      conversationAdmission: createFlowConversationAdmissionPort(
        conversationLifecycle.persistenceAdmission
      ),
    });
    imageIngress = await createConversationImageIngress({
      appDataRoot,
      storeId: managedImageStoreId,
      policy: LINNYA_FLOW_IMAGE_INGRESS_POLICY,
    });
    const incomingEventPreparer = new FlowIncomingEventPreparer({
      kind: 'enabled',
      imageIngress,
      assetIdentity: createWorkspaceAssetIdentityResolver({ db }),
    });
    const registeredChildRunInvoker = createRegisteredChildRunInvoker({
      runtime: agentRuntime,
      releaseReferenceReads: (conversationId, runId) =>
        clearDocumentReferenceMarkdownReader(db, JSON.stringify([conversationId, runId])),
      telemetryPort,
      commandRuntime: commandAgentRuntimes.child,
      childRunInvoker: dependencies.agentToolEnvironment
        ? createLinnyaChildRunInvoker({
            telemetryPort,
            auditPort,
            llmInputMaterializer,
            modelInputResolver: toolModelInputResolver,
            toolRuntime: dependencies.agentToolEnvironment.toolRuntime,
            toolManager: dependencies.agentToolEnvironment.toolManager,
          })
        : undefined,
    });
    // 运行中插话：路由写入、Linnkit 在工具批次结算后取用，二者共用同一份待送达列表。
    const pendingUserInputs = new PendingUserInputRegistry();
    const revisionSettings = createMarkdownRevisionSettings(path.join(appDataRoot, 'config', 'markdown_revisions.json'));
    dependencies.registerMarkdownRevisionSettings?.(revisionSettings);
    const agentRunner = new AgentRunnerService(executor, dbService, {
      // 同一运行内用户也可以切换模式，只传读口，不冻结本次运行的设置值。
      readMarkdownRevisionSettings: revisionSettings.read,
      pendingUserInputs,
      deliveries: createConversationDeliveryStore(db),
      claimRevocationNotices: createClaimRevocationNoticeStore(db),
      inboxNotifications: conversationId => pendingInboxNotifications(db, conversationId),
      recovery: {
        bindings: executionCheckpoints,
        checkpointer,
        descriptors: runDescriptors,
        releaseTerminalRun: runId =>
          releaseTerminalRunRecovery({
            runId,
            supervisor: agentRuntime.supervisor,
            // Graph 同时持有 local/闭包与持久断点，直接删 SQLite 会留下整段历史。
            clearCheckpoint: id => executor.clearCheckpoint(id),
            descriptors: runDescriptors,
          }),
      },
      costCollector: agentRuntime.costCollector,
      registeredChildRunInvoker,
      commandPermissionSettings,
      readConversationCommandPermission: executionRuntime.readConversationCommandPermission,
      workspaceMutationPublisher: {
        publish: event => dependencies.rendererIntegration.publishWorkspaceMutation(event),
      },
      physicalFileReader,
      conversationWorkDirectoryAdmission: conversationLifecycle.workDirectoryAdmission,
      managedImageIngress,
      toolResultAssetClaims: toolResultAssetClaims,
      commandRuntime: commandAgentRuntimes.root,
    });

    const projects = createProjectLifecycle(db);
    const readProjectMetadata = createProjectMetadataReader(projects, createHostProjectLocalFolders(db));
    // 3. 创建编排器（统一只走 AgentRunner；旧编排概念已废弃）
    const initializedFlowOrchestrator = new FlowOrchestrator(
      historyHandler,
      agentRunner,
      persistenceCoordinator,
      incomingEventPreparer,
      agentRuntime,
      readProjectMetadata,
      pendingUserInputs,
    );
    flowOrchestrator = initializedFlowOrchestrator;
    dependencies.registerClaimRevocationCancel(async (runId, conversationId) => {
      await initializedFlowOrchestrator.cancelRun(runId, conversationId, 'record_claim_revoked');
    });
    agentRunActivity = createForegroundAgentRunActivity({
      supervisor: agentRuntime.supervisor,
      flow: initializedFlowOrchestrator,
      readConversationTitle: async conversationId =>
        (await conversationEventStore.getConversationMetadata(conversationId))?.title ?? null,
    });
    const conversationCleanup = conversationLifecycle.bindCleanup({
      commands: commandScope.conversationCleanupCommands,
      approvals: commandScope.conversationApprovalDeletion,
      commandCardSettlements: commandScope.conversationCardSettlementDeletion,
      stopFlowAndWait: conversationId =>
        initializedFlowOrchestrator.stopConversationActivityAndWait(conversationId),
    });
    const deletionCatalog = createSqliteProjectDeletionCatalog(db, projects);
    dependencies.projectDeletionRegistration.register({
      requestDeletion(projectId) {
        const deletion = (stopScheduledRuns?: () => Promise<void>) => createProjectDeletionUseCase({
          catalog: deletionCatalog, conversations: conversationCleanup, stopScheduledRuns,
        }).requestDeletion(projectId);
        return scheduledTasks ? scheduledTasks.withProjectDeletion(projectId, deletion) : deletion();
      },
    });
    storageSpaceUseCase = createStorageSpaceUseCase({
      inventory: createLocalManagedStorageInventoryPort({
        appDataRoot,
        workspaceRoot,
        conversationWorkFilesRoot: path.join(
          appDataRoot,
          CONVERSATION_WORK_DIRECTORY_NAMESPACE,
          'v1',
          CONVERSATION_WORK_DIRECTORY_CONTENT_DIRECTORY
        ),
        attachmentRoots: [attachmentPaths.managedRoot],
        diagnosticLogRoot: path.join(workspaceRoot, 'logs'),
        artifactsRoot: path.join(workspaceRoot, 'Artifacts', 'v1'),
      }),
      cleanup: conversationCleanup,
    });
    const storageMeasurer = createProjectConversationStorageMeasurer({
      db,
      workDirectoryUsage: conversationLifecycle.workDirectoryUsage,
    });
    projectConversationMeasurer = storageMeasurer;

    // cleanup job 是崩溃前已经持久化的用户意图。必须在开放 History/Flow 路由前重放，
    // 否则旧对话可能先接收新消息，再被恢复流程删除。
    const cleanupRecovery = await conversationCleanup.recoverPending();
    if (cleanupRecovery.failures.length > 0) {
      logger.error('[ConversationCleanup] 启动恢复仍有未完成任务', {
        listedCount: cleanupRecovery.listedCount,
        completedCount: cleanupRecovery.completedCount,
        supersededCount: cleanupRecovery.supersededCount,
        failures: cleanupRecovery.failures.map(({ job, failure }) => ({
          conversationId: job.conversationId,
          jobId: job.jobId,
          code: failure.code,
          stage: failure.stage,
        })),
      });
    } else if (cleanupRecovery.listedCount > 0) {
      logger.info('[ConversationCleanup] 启动恢复已完成', cleanupRecovery);
    }

    const initializedHistoryService = new HistoryService(
      conversationEventStore,
      createSqliteUiMessagesReader(db),
      conversationCleanup,
      conversationCleanup,
      createConversationContextUsageReader({
        readMetadata: conversationId =>
          conversationEventStore.getConversationMetadata(conversationId),
        readHistory: async conversationId =>
          (await flowHistory.readForegroundFrom(conversationId)).events,
        readProjectMetadata,
        toolRuntime: dependencies.agentToolEnvironment?.toolRuntime ?? defaultToolRuntimePort,
        toolManager: dependencies.agentToolEnvironment?.toolManager,
      })
    );
    historyService = initializedHistoryService;
    const detachedFlow = {
      start: (request: ConversationNextRequest) => initializedFlowOrchestrator.nextDetached(request),
      stop: (runId: string, conversationId: string, reason: string) =>
        initializedFlowOrchestrator.cancelRun(runId, conversationId, reason),
    };
    const chatModelAvailable = createChatModelAvailability(modelCatalog, providerAccountRegistry, Boolean(modelsFailure));
    dependencies.commentAgentRunsRegistration.register(
      createWorkspaceCommentAgentRuns({
        databaseService: dbService,
        publisher: { publish: event => dependencies.rendererIntegration.publishWorkspaceMutation(event) },
        flow: detachedFlow,
        conversations: initializedHistoryService,
        activity: createConversationActivityPorts(db, dependencies.commandApprovalControl),
        modelAvailable: chatModelAvailable,
      }),
      listener => {
        const subscriptions = [
          subscribeRunActivity(db, listener),
          executionRuntime.subscribeCommandApprovals?.(listener),
          // 评论可能在正文里删掉（Markdown），也可能在评论表里删掉，两种事件都要听。
          dependencies.subscribeWorkspaceMutations(event => {
            if (event.type === 'workspace.document.updated' || event.type === 'workspace.comments.updated') listener();
          }),
        ];
        return () => { for (const unsubscribe of subscriptions) unsubscribe?.(); };
      },
    );
    delegations = createConversationDelegationRuntime({
      db, flow: initializedFlowOrchestrator, approvals: dependencies.commandApprovalControl,
      subscribeApprovals: executionRuntime.subscribeCommandApprovals,
      subscribeModels: listener => modelCatalog.onUserModelCatalogChanged(() => listener()),
      modelAvailable: chatModelAvailable,
      onError: error => logger.error('[ConversationDelivery] 后台送达核对失败', error),
    });
    conversationDecisions = createConversationDecisionRuntime({
      db,
      admission: conversationLifecycle.workDirectoryAdmission,
      fileReader: physicalFileReader,
      collaborators: { delegations: delegations.reader, deliveries: delegations.delivery },
    });
    app.use('/api/v1/conversation-decisions', createConversationDecisionRouter(conversationDecisions));
    // 卡片上的“已送达”取自送达登记，所以两边的变化都要让界面重读。
    // 写入可能还在事务里，合并延迟后再发信号，重读时事务已结束。
    connectConversationActivityChanges({
      subscribe(listener) {
        const decisions = subscribeConversationDecisions(db, listener);
        const deliveries = subscribeConversationDeliveries(db, listener);
        // 主控没有可用模型时，卡片改归用户处理，打开着的对话也要换成可答的样子。
        const models = modelCatalog.onUserModelCatalogChanged(() => listener());
        return () => { decisions(); deliveries(); models(); };
      },
      publish: () => dependencies.rendererIntegration.publishConversationDecisionsChanged(),
      onPublishFailure: error => logger.warn('[ConversationDecisions] 决策卡失效信号发送失败', {
        errorName: error instanceof Error ? error.name : typeof error,
      }),
    });
    if (executionRuntime.conversationPermissions && dependencies.scheduledTaskSchedulerLifecycleRegistration) {
      const settings = createScheduledTaskSettings(path.join(appDataRoot, 'config', 'scheduled_tasks.json'));
      const usage = createScheduledTaskUsage(db);
      const scheduledStore = createSqliteScheduledTasks(db);
      const desktop = dependencies.readScheduledTaskTimezone !== undefined;
      const development = desktop && dependencies.backendBootstrap.distributionIdentity.kind === 'source';
      const scheduledClock = createDesktopScheduledTaskClock({
        readSystemTimezone: dependencies.readScheduledTaskTimezone,
        development: development ? dependencies.backendBootstrap.scheduledTasksDevelopment : undefined,
      });
      const taskExecution = createScheduledTaskExecution({
        flow: detachedFlow,
        history: initializedHistoryService,
        permissions: executionRuntime.conversationPermissions,
        activity: createConversationActivityPorts(db, dependencies.commandApprovalControl),
      });
      const tasks = createScheduledTasks({
        store: scheduledStore,
        schedulerEnabled: desktop && dependencies.backendBootstrap.scheduledTasksEnabled === true,
        buildTime: dependencies.backendBootstrap.scheduledTasksBuildTime,
        now: scheduledClock.now,
        timezone: scheduledClock.timezone,
        refreshTimezone: scheduledClock.refreshTimezone,
        projectExists: projectId => projects.list().some(project => project.id === projectId),
        defaultModel: () => settings.read().default_model_config_id ?? null,
        modelAvailable: chatModelAvailable,
        customAgent: agentId => {
          const current = userCustomizations.customAgents.read(agentId);
          if (current.status !== 'ok') return null;
          const { model } = current.agent.definition;
          return { fixedModelId: model.kind === 'fixed' ? model.modelConfigId : null };
        },
        execution: taskExecution,
        command: commandScope.scheduledCommand,
        folderWatch: createNodeFolderWatchPort(),
        settings,
        usage: run => run.run_id ? usage.tokens(run.run_id) : null,
        storage: usage.storage,
        async measureStorage(project_id, conversationId) {
          await storageMeasurer.measure({ project_id, conversation_ids: [conversationId] });
        },
        publish: () => dependencies.rendererIntegration.publishScheduledTasksChanged(),
        // 只有 Desktop 有通知端口；CLI Runtime 没有可弹提示的界面，状态仍可用 linnya schedules 查看。
        notify: dependencies.notifyScheduledTask ?? (async () => undefined),
        logError: (message, error) => logger.error(message, error),
      });
      scheduledTasks = tasks;
      if (development) {
        app.use('/api/v1/debug/scheduled-tasks', createScheduledTaskClockDebugRouter({ configure: scheduledClock.configure, recheck: tasks.recheck }));
      }
      const unsubscribeRun = subscribeRunActivity(db, conversationId => {
        queueMicrotask(() => { if (scheduledStore.readRunForConversation(conversationId)) tasks.poke(); });
      });
      const unsubscribeApprovals = executionRuntime.subscribeCommandApprovals?.(tasks.poke);
      dependencies.scheduledTaskSchedulerLifecycleRegistration.register(tasks, {
        ...tasks.lifecycle,
        stop() {
          unsubscribeRun();
          unsubscribeApprovals?.();
          return tasks.lifecycle.stop();
        },
      });
    }
    conversationControlUseCase = createLinnyaConversationControlUseCase({
      commandApprovals: dependencies.commandApprovalControl,
      externalCommandApproval: dependencies.externalCommandApproval,
      projects: createProjectLifecycle(db, {
        publish: event => dependencies.rendererIntegration.publishWorkspaceMutation(event),
      }),
      flow: initializedFlowOrchestrator,
      runs: agentRuntime.supervisor,
      executionProgress: checkpointer,
      modelCatalog,
      providerAccounts: providerAccountRegistry,
      modelsUnavailableReason: modelsFailure?.message ?? null,
      history: initializedHistoryService,
      telemetry: telemetryPort,
      events: createEventStoreExecutionAuditEventPort(conversationEventStore),
      tools: dependencies.agentToolEnvironment?.toolRuntime ?? defaultToolRuntimePort,
      commands: commandScope.linnyaCommandRuntime,
      conversationDirectories: conversationLifecycle.workDirectoryAdmission,
      auditControl: agentRuntime.audit,
      decisions: conversationDecisions,
      ...(imagePreview ? { attachmentImages: imagePreview } : {}),
    });
    const workbenchPorts = createWorkbenchPorts(db, {
      respond: conversationControlUseCase.respond,
      activity: createConversationActivityPorts(db, dependencies.commandApprovalControl),
      readMessageTail: conversationId => initializedHistoryService.readUiMessagesTail(conversationId, 200),
      listSchedules: () => createSqliteScheduledTasks(db).list(),
      decisions: conversationDecisions,
      delegations: delegations.reader,
      reportFailure: (source, error) => logger.warn(`[Workbench] 来源 ${source} 读取失败`, error),
    });
    connectWorkbenchSources(db, {
      subscribeApprovals: executionRuntime.subscribeCommandApprovals,
      // 主控没有可用模型时，等它处理的卡会改归用户，所以模型目录变化也要重读。
      additional: [
        listener => subscribeConversationDecisions(db, listener),
        listener => modelCatalog.onUserModelCatalogChanged(() => listener()),
      ],
      publish: stepOnly => dependencies.rendererIntegration.publishWorkbenchChanged(stepOnly),
      onPublishFailure: error => logger.warn('[Workbench] 失效信号发送失败', error),
    });
    // 对话等待（批准命令、回答提问）与归用户处理的待答决策卡通知。
    // 设置与可见性上报随桌面会话挂载。
    const conversationAttentionSettings = createConversationAttentionSettings(
      path.join(appDataRoot, 'config', 'conversation_attention.json'),
    );
    const conversationAttentionVisibility = createConversationAttentionVisibilityTracker();
    const notifyConversationAttention = dependencies.notifyConversationAttention;
    workbenchBatches = createWorkbenchBatches({
      ports: workbenchPorts, decisions: conversationDecisions,
      onChanged: () => dependencies.rendererIntegration.publishWorkbenchChanged(false),
      notify: async count => {
        if (notifyConversationAttention && conversationAttentionSettings.read().enabled) {
          await notifyConversationAttention({ kind: 'workbench_batch', count });
        }
      },
    });
    app.use('/api/v1/workbench', createWorkbenchRouter(workbenchPorts, workbenchBatches));
    let disposeConversationAttention: (() => void) | null = null;
    if (notifyConversationAttention) {
      const attentionActivity = createConversationActivityPorts(db, dependencies.commandApprovalControl);
      const attentionFacts = createConversationAttentionFactsAdapter(db, dependencies.commandApprovalControl);
      const attentionHandle = connectConversationAttention({
        subscribe: listener => {
          const unsubscribeRuns = subscribeRunActivity(db, listener);
          const unsubscribeApprovals = executionRuntime.subscribeCommandApprovals?.(listener);
          const unsubscribeDecisions = subscribeConversationDecisions(db, listener);
          // 主控没有可用模型时，等它处理的卡会改归用户。
          const unsubscribeModels = modelCatalog.onUserModelCatalogChanged(() => listener());
          return () => {
            unsubscribeRuns();
            unsubscribeApprovals?.();
            unsubscribeDecisions();
            unsubscribeModels();
          };
        },
        ports: {
          listActivities: () => listConversationActivities(attentionActivity),
          readPendingApprovalIds: attentionFacts.readPendingApprovalIds,
          readPendingInteractionId: attentionFacts.readPendingInteractionId,
          readExternalSender: createRunExternalSenderReader(db),
          isScheduledRun: attentionFacts.isScheduledRun,
          delegations: delegations.reader,
          decisions: conversationDecisions,
          readConversationMeta: attentionFacts.readConversationMeta,
          isEnabled: () => conversationAttentionSettings.read().enabled,
          isConversationVisible: conversationAttentionVisibility.isConversationVisible,
          notify: notifyConversationAttention,
          logError: (message, error) => logger.error(message, error),
        },
      });
      await attentionHandle.ready;
      disposeConversationAttention = attentionHandle.dispose;
    }
    dependencies.conversationAttentionRegistration?.register({
      settings: conversationAttentionSettings,
      visibility: conversationAttentionVisibility,
      dispose: () => disposeConversationAttention?.(),
    });
    logger.info('✅ 历史管理服务已初始化');
    logger.info('✅ 流程编排器已初始化');
  } catch (e) {
    if (
      e instanceof ConversationRuntimeInitializationError &&
      !commandProductionScope &&
      !sandboxProductionScope
    ) {
      // Factory 已经创建过 production owner 并完成失败收口；不能把它降级成可重试的
      // “会话路由不可用”，否则同一 App 进程可能再次创建第二套 owner。
      throw e;
    }
    if (commandProductionScope || sandboxProductionScope) {
      const cleanupFailures: unknown[] = [];
      const endOwners: Array<() => Promise<void>> = [];
      if (commandProductionScope) {
        const commandScope = commandProductionScope;
        endOwners.push(() => commandScope.endOwnerAndWait());
      }
      if (sandboxProductionScope) {
        const sandboxScope = sandboxProductionScope;
        endOwners.push(() => sandboxScope.endOwnerAndWait());
      }
      for (const endOwner of endOwners) {
        try {
          await endOwner();
        } catch (cleanupFailure: unknown) {
          cleanupFailures.push(cleanupFailure);
        }
      }
      commandProductionScope = null;
      sandboxProductionScope = null;
      storageSpaceUseCase = null;
      projectConversationMeasurer = null;
      throw new ConversationRuntimeInitializationError(e, cleanupFailures);
    }
    logger.error('⚠️ 会话服务初始化失败:', e);
    logger.error('错误堆栈:', e instanceof Error ? e.stack : '无堆栈信息');
    logger.error('💡 提示：请检查以下内容：');
    logger.error('  1. 数据库路径是否有写入权限');
    logger.error('  2. 环境变量 LINNYA_DEV_MODE 是否正确设置');
    logger.error('  3. 查看日志文件以获取详细错误信息');
    conversationInitError = e;
    conversationInitErrorMessage = formatRouteInitError(e);
  }

  // --- 路由挂载 ---
  if (
    historyService &&
    delegations &&
    flowOrchestrator &&
    agentRunActivity &&
    imageIngress &&
    imagePreview &&
    documentImagePreview &&
    fileLinkRuntime &&
    commandProductionScope &&
    sandboxProductionScope &&
    storageSpaceUseCase &&
    projectConversationMeasurer &&
    conversationControlUseCase &&
    auditControl
  ) {
    const db = getDatabaseService().getDb();
    const conversationActivity = createConversationActivityPorts(db, dependencies.commandApprovalControl);
    const readLinks = delegations.links;
    const preparedRoutes = await completeConversationRuntimeInitialization({
      commandScope: commandProductionScope,
      sandboxScope: sandboxProductionScope,
      prepareRoutes: () => ({
        attachments: createConversationImageAttachmentRouter({
          imageIngress,
          maxImageBytes: LINNYA_FLOW_IMAGE_INGRESS_POLICY.maxImageBytes,
        }),
        conversationImagePreview: createWorkspaceImagePreviewRouter({ imagePreview }),
        conversationFileImages: createConversationFileImageRouter(fileLinkRuntime),
        workspaceImagePreview: createWorkspaceImagePreviewRouter({ imagePreview }),
        documentImagePreview: createWorkspaceImagePreviewRouter({ imagePreview: documentImagePreview }),
        clientNotices: createConversationClientNoticeRouter(createSqliteClientNoticeAdmission({
          db,
          project: fact => new SqliteUiProjectionApplier(db).projectClientNotice(fact),
        })),
        activity: createConversationActivityRouter(conversationActivity, readLinks),
        history: createHistoryRouter(historyService),
        flow: createConversationFlowRouter(flowOrchestrator),
        storageSpace: createStorageSpaceRouter(storageSpaceUseCase),
        projectConversations: createProjectConversationsRouter({ db, measurer: projectConversationMeasurer,
          activity: conversationActivity }),
      }),
      registerCommandOwner: lifecycle =>
        dependencies.commandOwnerLifecycleRegistration.register(lifecycle),
      registerSandboxOwner: lifecycle =>
        dependencies.sandboxOwnerLifecycleRegistration.register(lifecycle),
      installSandboxRunner: installDefaultSandboxRunner,
    });
    const { submitDataEntry } = commandProductionScope;
    registration.start(submitDataEntry);
    commandProductionScope = null;
    sandboxProductionScope = null;

    // 沿用本机控制连接的鉴权，命令提交不需要启动对话。项目由 URL 指定，接收方核对目标归属。
    app.post(CONVERSATION_CONTROL_BRIDGE_PATH + '/inbox/:projectId', json({ limit: '10mb' }), (request, response) => {
      response.setHeader('cache-control', 'no-store');
      const body = InboxReceiveSchema.safeParse(request.body);
      if (!body.success) return response.status(400).end();
      try {
        return response.json(inbox.receive(request.params.projectId, body.data));
      } catch (error) {
        if (error instanceof InboxRequestError) return response.status(400).end();
        throw error;
      }
    });

    app.post(CONVERSATION_CONTROL_BRIDGE_PATH + '/data-entry/:projectId', json({ limit: '10mb' }), (request, response) => {
      const result = submitDataEntry(request.body, {
        projectId: request.params.projectId,
        signal: new AbortController().signal,
      });
      response.setHeader('cache-control', 'no-store');
      response.json(result);
    });

    app.use('/api/v1/conversation', preparedRoutes.attachments);
    app.use('/api/v1/conversation', preparedRoutes.conversationImagePreview);
    app.use('/api/v1/conversation', preparedRoutes.conversationFileImages);
    app.use('/api/v1/workspace', preparedRoutes.workspaceImagePreview);
    app.use('/api/v1/markdown', preparedRoutes.documentImagePreview);
    app.use('/api/v1/conversation', preparedRoutes.clientNotices);
    app.use('/api/v1/conversation', preparedRoutes.activity);
    app.use('/api/v1/conversation', preparedRoutes.history);
    app.use('/api/v1/conversation', preparedRoutes.flow);
    app.use('/api/v1/storage-space', preparedRoutes.storageSpace);
    app.use('/api/v1/project-conversations', preparedRoutes.projectConversations);
    // 运行状态写入后让各窗口重读侧栏状态；订阅与本进程的数据库连接同寿命。
    connectConversationActivityChanges({
      subscribe: listener => subscribeRunActivity(db, listener),
      publish: () => dependencies.rendererIntegration.publishConversationActivityChanged(),
      onPublishFailure: error => logger.warn('[ConversationActivity] 运行状态失效信号发送失败', {
        errorName: error instanceof Error ? error.name : typeof error,
      }),
    });
    // 启动恢复在订阅之前收口遗留运行；App Server 重启后已打开的窗口要重读一次，
    // 先于本接口挂载就读取失败的窗口也靠这一次补上。
    dependencies.rendererIntegration.publishConversationActivityChanged();
    app.use(
      CONVERSATION_CONTROL_BRIDGE_PATH,
      createConversationControlBridgeRouter({
        useCase: conversationControlUseCase,
        appInstanceId: hostContext.conversationControl.appInstanceId,
        appVersion: dependencies.backendBootstrap.applicationVersion,
        auditControl,
        // 真正运行的源码由 Backend bundle 所在 checkout 决定；测试的数据根可独立隔离。
        sourceCheckout: dependencies.backendBootstrap.packaged
          ? null
          : readSourceCheckoutIdentity(
              path.resolve(realpathSync(dependencies.backendBootstrap.mainBundleDirectory), '../..')
            ),
        diagnostics: {
          error: (message, context) => logger.error(message, context),
        },
      })
    );
    conversationControlBridgeMounted = true;
    conversationRoutesMounted = true;
    dependencies.registerDelegations(delegations);
    dependencies.agentRunActivityRegistration.register(agentRunActivity);
    logger.info('✅ 会话图片、预览、历史、流程、CLI 控制桥与存储空间路由已挂载');
  } else {
    logger.error('❌ 对话流程启动失败，无法挂载路由！初始化错误:', conversationInitError);
    conversationInitErrorMessage =
      conversationInitErrorMessage ?? formatRouteInitError(conversationInitError);
  }

  // 注意：旧的 /api/v1/generate 端点已移除
  // 前端应使用新的统一端点：/api/v1/conversation/next
  logger.info('ℹ️ 旧的 /api/v1/generate 端点已移除，请使用 /api/v1/conversation/next');

  // ==================== 第三方服务路由 ====================
  app.use('/api/v1/ollama', ollamaRouter);
  logger.info('✅ Ollama代理路由已挂载: /api/v1/ollama');

  if (conversationRoutesMounted) {
    logger.info('🎯 所有关键路由配置完成');
  } else {
    logger.error('⚠️ 路由配置部分完成：会话历史与会话流程路由不可用', {
      conversationInitError: conversationInitErrorMessage,
    });
  }

  return {
    conversationRoutesMounted,
    conversationControlBridgeMounted,
    conversationInitError: conversationInitErrorMessage,
  };
}

/**
 * 获取路由配置摘要
 *
 * @description
 * 功能：返回当前配置的路由摘要信息
 * 输入：服务依赖对象
 * 输出：路由配置摘要
 * 副作用：无
 *
 * @param dependencies 服务依赖对象
 * @returns 路由配置摘要
 */
export function getRouteSummary(
  dependencies: RouteDependencies,
  routeResult?: Pick<
    RouteConfigurationResult,
    'conversationRoutesMounted' | 'conversationControlBridgeMounted'
  >
) {
  const conversationRoutes = routeResult?.conversationRoutesMounted
    ? [
        'GET /api/v1/conversation/list',
        'GET /api/v1/conversation/:id/events/paginated',
        'GET /api/v1/conversation/:id/ui-messages/tail',
        'GET /api/v1/conversation/:id/context-usage',
        'GET /api/v1/conversation/:id/ui-messages/before',
        'GET /api/v1/conversation/:id/ui-messages/after',
        'GET /api/v1/conversation/:id/ui-messages/around',
        'GET /api/v1/conversation/:id/turns',
        'GET /api/v1/conversation/:id/subrun-trace',
        'GET /api/v1/conversation/:id/metadata',
        'PUT /api/v1/conversation/:id/title',
        'PUT /api/v1/conversation/:id/pinned',
        'DELETE /api/v1/conversation/:id',
        'POST /api/v1/conversation/attachments/images',
        'DELETE /api/v1/conversation/attachments/images/:draftId',
        'GET /api/v1/conversation/assets/images/:assetId/content',
        'GET /api/v1/conversation/file-images/content',
        'GET /api/v1/workspace/assets/images/:assetId/content',
        'GET /api/v1/markdown/assets/images/:assetId/content',
        'GET /api/v1/storage-space/overview',
        'DELETE /api/v1/storage-space/conversations/:conversationId/work-directory',
        'GET /api/v1/project-conversations/:projectId',
        'GET /api/v1/project-conversations/:projectId/search?q=',
        'GET /api/v1/project-conversations/:projectId/conversations/:conversationId',
        'POST /api/v1/project-conversations/:projectId/storage/measure',
        'POST /api/v1/conversation/next (Agent 运行)',
      ]
    : [];

  return {
    coreRoutes: [
      'GET /health',
      'GET /api/v1/providers',
      'GET /api/v1/providers/:providerDefinitionId',
      'POST /api/v1/provider-onboarding/direct-providers',
      'POST /api/v1/custom-api-onboarding/models',
      `POST ${ONE_SHOT_GENERATION_PATH}`,
      'GET /api/v1/models',
      'POST /api/v1/models',
      'PUT /api/v1/models/:id',
      'DELETE /api/v1/models/:id',
      'GET /static/images/:filename',
    ],
    serviceRoutes: {
      transcription: dependencies.transcriptionService
        ? ['POST /api/v1/transcription/transcribe']
        : [],
      chat: conversationRoutes,
      knowledgeBase: ['POST /api/v1/plugins/:pluginId/documents/upload'],
      ppt: [],
      agent: routeResult?.conversationRoutesMounted ? ['POST /api/v1/conversation/next'] : [],
    },
    thirdPartyRoutes: ['POST /api/v1/ollama/tags'],
    conversationControlRoutes: routeResult?.conversationControlBridgeMounted
      ? [
          `POST ${CONVERSATION_CONTROL_BRIDGE_PATH}/handshake`,
          `POST ${CONVERSATION_CONTROL_BRIDGE_PATH}/commands`,
        ]
      : [],
  };
}

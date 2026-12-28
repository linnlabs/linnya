import { installPluginWorkerRuntime } from '../../adapters/plugin-worker-queue/ports/pluginWorkerRuntime';
import { modelCatalog } from '../../../../domains/model-catalog';
import { providerAccountRegistry } from '../../../../domains/provider-account';
import {
  BackendRuntimeOwner,
  getBackendRuntimeOwner,
  getExistingBackendRuntimeOwner,
} from './backendRuntimeOwner';
import { Logger } from '../../../../shared/logger';
import type { AppServerBackendConfiguration } from '../../app-server-bootstrap';
import { installWebPageRenderer } from '../../../../tools/web/webread/ports/webPageRenderer';
import type { RouteDependencies } from '../../../../electron-main/routes';
import { ConversationRuntimeInitializationError } from '../../application/conversation-runtime';
import {
  createBackendHiddenWorkerRuntime,
  installBackendHiddenWorkerRuntimePort,
  installBackendRendererIntegrationPort,
  installBackendTextMeasurementRuntimeDependencies,
  installDesktopRasterPdfDocumentPort,
} from '../../desktop-capabilities';
import type { BackendHostDependencies } from '../definitions/backendHostDependencies';
import { installWorkspaceMutationPublisher } from '../../../../features/workspace/orchestration/workspaceMutationPublisherRegistry';
import { installRuntimePathRoots } from '../../../../shared/runtime-paths';
import { installDistributionIdentity } from '../../../../shared/distribution-identity';
import { syncRegisteredBackendPluginRuntimeResources } from '../../plugin-registry/builtin';

const logger = new Logger('App-Server-Backend');
let uninstallPluginWorkerRuntime: (() => void) | null = null;
let uninstallWebPageRenderer: (() => void) | null = null;

class BackendShutdownError extends Error {
  constructor(readonly failures: readonly unknown[]) {
    super('App Server Backend 存在多个未完成的收口步骤');
    this.name = 'BackendShutdownError';
  }
}

/** Backend 唯一启动编排；不注册 Electron IPC，也不选择物理宿主 adapter。 */
export async function initializeAppServerBackend(
  config: AppServerBackendConfiguration,
  hostDependencies: BackendHostDependencies
): Promise<BackendRuntimeOwner> {
  installRuntimePathRoots(hostDependencies.bootstrap.runtimePathRoots);
  installDistributionIdentity(hostDependencies.bootstrap.distributionIdentity);
  uninstallPluginWorkerRuntime?.();
  uninstallPluginWorkerRuntime = installPluginWorkerRuntime(
    hostDependencies.processRuntime.queueWorkers.pluginBootstrapScriptPath
  );
  logger.info('App Server Backend 初始化开始');

  try {
    modelCatalog.installEndpointCredentialStorage(hostDependencies.credentialStorage);
    providerAccountRegistry.installCredentialStorage(hostDependencies.credentialStorage);
    installBackendHiddenWorkerRuntimePort(
      createBackendHiddenWorkerRuntime(hostDependencies.hiddenWorkerHost)
    );
    installBackendTextMeasurementRuntimeDependencies(hostDependencies.textMeasurement);
    installBackendRendererIntegrationPort(hostDependencies.rendererIntegration);
    installDesktopRasterPdfDocumentPort(hostDependencies.rasterPdfDocument);
    uninstallWebPageRenderer?.();
    uninstallWebPageRenderer = installWebPageRenderer(hostDependencies.webPageRenderer);
    installWorkspaceMutationPublisher(
      hostDependencies.rendererIntegration.publishWorkspaceMutation
    );
    logger.info('Initializing App Server Backend...');

    const runtimeOwner = getBackendRuntimeOwner(
      hostDependencies.processRuntime.qdrant,
      hostDependencies.processRuntime.launchOwnedPipeProcess,
      hostDependencies.processRuntime.queueWorkers,
      hostDependencies.bootstrap.runtimePathRoots,
      hostDependencies.bootstrap.applicationVersion,
      hostDependencies.databaseStartupProgress
    );
    const port = await runtimeOwner.start(config);
    logger.info(`BackendRuntimeOwner 已启动: port=${port}`);

    try {
      const apiServer = runtimeOwner.getApiServer();
      const services = runtimeOwner.getServices();
      const routeDependencies: RouteDependencies = {
        scheduledTaskSchedulerLifecycleRegistration: {
          register: (tasks, lifecycle) => runtimeOwner.registerScheduledTasks(tasks, lifecycle),
        },
        registerInbox: (inbox, stop) => runtimeOwner.registerInbox(inbox, stop),
        commentAgentRunsRegistration: {
          register: (runs, subscribe) => runtimeOwner.registerCommentAgentRuns(runs, subscribe),
        },
        subscribeWorkspaceMutations: hostDependencies.subscribeWorkspaceMutations,
        conversationAttentionRegistration: {
          register: control => runtimeOwner.registerConversationAttention(control),
        },
        registerMarkdownRevisionSettings: settings => runtimeOwner.registerMarkdownRevisionSettings(settings),
        notifyScheduledTask: hostDependencies.notifyScheduledTask,
        notifyConversationAttention: hostDependencies.notifyConversationAttention,
        readScheduledTaskTimezone: hostDependencies.readScheduledTaskTimezone,
        projectDeletionRegistration: {
          register: deletion => runtimeOwner.registerProjectDeletion(deletion),
        },
        registerDelegations: runtime => runtimeOwner.registerDelegations(runtime),
        registerClaimRevocationCancel: cancel => runtimeOwner.registerClaimRevocationCancel(cancel),
        agentToolEnvironment: hostDependencies.agentToolEnvironment,
        commandApprovalControl: hostDependencies.commandApprovalControl,
        externalCommandApproval: hostDependencies.externalCommandApproval,
        transcriptionService: services.transcriptionService || undefined,
        startupCapabilityFailures: runtimeOwner.getStartupCapabilityFailures(),
        backendBootstrap: hostDependencies.bootstrap,
        externalAuthorizationBrowser: hostDependencies.externalAuthorizationBrowser,
        rendererIntegration: hostDependencies.rendererIntegration,
        conversationExecutionRuntimeFactory: hostDependencies.conversationExecutionRuntimeFactory,
        providerModelSynchronizationLifecycleRegistration: {
          register: lifecycle => runtimeOwner.registerProviderModelSynchronization(lifecycle),
        },
        commandOwnerLifecycleRegistration: {
          register: lifecycle => runtimeOwner.registerCommandOwnerLifecycle(lifecycle),
        },
        sandboxOwnerLifecycleRegistration: {
          register: lifecycle => runtimeOwner.registerSandboxOwnerLifecycle(lifecycle),
        },
        agentRunActivityRegistration: {
          register: activity => runtimeOwner.registerAgentRunActivity(activity),
        },
        userCustomizationsRegistration: {
          register: services => runtimeOwner.registerUserCustomizations(services),
        },
      };
      const routeResult = await apiServer.configureRoutes(routeDependencies);
      runtimeOwner.setRouteConfigurationResult(routeResult);

      if (!routeResult.conversationRoutesMounted) {
        // App Server 的 ready 是 Host 可以接收新会话的业务承诺。只启动 HTTP 端口
        // 不能算 ready，否则 CLI 会拿到一个 doctor 可达、send 却必然失败的假运行时。
        throw new Error(
          `App Server conversation routes 初始化失败: ${routeResult.conversationInitError ?? 'unknown_error'}`
        );
      }
      logger.info('App Server Backend 路由配置完成');
    } catch (routeError: unknown) {
      logger.error('App Server Backend 路由配置失败', routeError);
      const routeErrorMessage =
        routeError instanceof Error
          ? `${routeError.name}: ${routeError.message}`
          : 'unknown_route_configuration_error';
      runtimeOwner.setRouteConfigurationResult({
        conversationRoutesMounted: false,
        conversationControlBridgeMounted: false,
        conversationInitError: routeErrorMessage,
      });
      if (routeError instanceof ConversationRuntimeInitializationError) {
        runtimeOwner.markConversationRuntimeAppOwnerEnded();
      }
      await runtimeOwner.stop();
      throw routeError;
    }

    logger.info(`App Server Backend ready: port=${port}`);
    runtimeOwner.startProviderModelSynchronization();
    return runtimeOwner;
  } catch (error: unknown) {
    uninstallPluginWorkerRuntime?.();
    uninstallPluginWorkerRuntime = null;
    uninstallWebPageRenderer?.();
    uninstallWebPageRenderer = null;
    logger.error('App Server Backend 初始化失败', error);
    throw error;
  }
}

export async function shutdownAppServerBackend(): Promise<void> {
  const failures: unknown[] = [];
  try {
    logger.info('App Server Backend 开始关停');
    await getExistingBackendRuntimeOwner()?.stop();
  } catch (error: unknown) {
    failures.push(error);
  }

  uninstallWebPageRenderer?.();
  uninstallWebPageRenderer = null;

  try {
    await syncRegisteredBackendPluginRuntimeResources(new Set());
  } catch (error: unknown) {
    failures.push(error);
  }

  uninstallPluginWorkerRuntime?.();
  uninstallPluginWorkerRuntime = null;

  if (failures.length > 0) {
    const failure = failures.length === 1 ? failures[0] : new BackendShutdownError(failures);
    logger.error('Failed to shut down App Server Backend:', failure);
    throw failure;
  }
  logger.info('App Server Backend 已关停');
}

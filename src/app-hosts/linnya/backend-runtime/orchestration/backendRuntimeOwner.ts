import type { ConversationDelegationRuntime } from '../../adapters/conversation-delegation';
import { registerPluginVectorRuntimeFactory } from '../../plugin-registry/pluginVectorRuntimeFactory';
import { resolveRegisteredPluginDataRoot } from '../../plugin-registry/pluginDataRoot';
import { deactivateStaleBackendPluginClis } from '../../plugin-registry/pluginCliInvocationRuntime';
import {
  beginBackendPluginRuntimeShutdown,
  hasActiveBackendPluginWork,
  stopBackendPluginRuntimeEffects,
} from '../../plugin-registry/runtimeEffectRuntime';
/**
 * @file src/app-hosts/linnya/backend-runtime/orchestration/backendRuntimeOwner.ts
 *
 * @brief Backend 服务生命周期协调器
 *
 * @description
 * 这个服务管理器负责协调整个后端服务的生命周期，包括：
 * 1. Qdrant 服务管理
 * 2. 所有应用服务的初始化
 * 3. API 服务器的启动和停止
 *
 * 重构后职责更加清晰，仅作为顶层协调器，具体实现委托给专门的模块。
 *
 * @see
 * - `ApiServer` - 负责 Express 服务器管理
 * - `ServiceInitializer` - 负责服务初始化
 */

// 导入Qdrant管理器
import {
  QdrantRuntimeUnavailableError,
  type QdrantRuntimeUnavailableReason,
} from '../../../../infra/adapters/vector-store/qdrant/errors';
import { QdrantManager } from '../../../../electron-main/services/qdrantManager';
import {
  createOnDemandQdrantRuntime,
  type OnDemandQdrantRuntime,
} from '../../../../infra/adapters/vector-store/qdrant/process-runtime/orchestration/createOnDemandQdrantRuntime';

// 导入新的模块化组件
import { ApiServer } from '../../../../electron-main/services/apiServer';
import {
  ServiceInitializer,
  type InitializedServices,
} from '../../../../electron-main/services/serviceInitializer';
import type { CommentAgentRuns } from '../../application/comment-agent-runs';
import type { ProjectInbox } from '../../application/inbox';
import type { ScheduledTasks, ScheduledTaskSchedulerLifecycle } from '../../application/scheduled-tasks';
import type { ConversationAttentionControl } from '../../application/conversation-attention';
import type { MarkdownRevisionSettingsPort } from '../../adapters/document-file-write/createMarkdownRevisionSettings';
import type { UserCustomizations } from '../../application/user-customizations';
import type { ProviderModelSynchronizationLifecycle } from '../../application/provider-onboarding';
import type { RouteConfigurationResult } from '../../../../electron-main/routes/index';
import type { AppServerBackendConfiguration } from '../../app-server-bootstrap';
import { QueueManager } from '../../../../infra/task-queue/queues';
import type { CommandAppOwnerLifecyclePort } from '../../adapters/commands/production-runtime';
import type { SandboxAppOwnerLifecyclePort } from '../../application/conversation-runtime';
import {
  QdrantDataDirectoryTooLongError,
  type QdrantProcessRuntime,
} from '../../../../infra/adapters/vector-store/qdrant';
import type { LaunchOwnedPipeProcess } from '../../../../shared/process-runtime';
import type { QueueWorkerRuntime } from '../../../../infra/task-queue/definitions/queueWorkerRuntime';
import type { RuntimePathRoots } from '../../../../shared/runtime-paths';
import {
  describeStartupCapabilityFailure,
  findStartupCapabilityFailure,
  type StartupCapability,
  type StartupCapabilityFailure,
} from '../../../../electron-main/services/startup/startupCapabilityFailure';
import type { DatabaseStartupProgressPort } from '../../../../electron-main/services/database/databaseStartupProgress';
import type { PluginRemoteWork } from '../../../../features/plugins/install/orchestration/createPluginRemoteWork';
import type { ProjectDeletionUseCasePort } from '../../application/project-deletion';
import type { CancelClaimRevocationRun } from '../../application/semantic-records/orchestration/recordClaimRevocationEvent';
import type {
  ForegroundAgentRunActivityPort,
  ForegroundAgentRunPauseSettlement,
} from '../../adapters/flow/interactive-run/orchestration/foregroundAgentRunActivity';

const EMPTY_AGENT_RUN_PAUSE_SETTLEMENT: ForegroundAgentRunPauseSettlement = Object.freeze({
  pausedConversationIds: Object.freeze([]),
  unpausableConversationIds: Object.freeze([]),
});

export class BackendRuntimeShutdownError extends Error {
  constructor(readonly failures: readonly unknown[]) {
    super('App Server Backend 停止时存在未完成的收口步骤');
    this.name = 'BackendRuntimeShutdownError';
  }
}

export class BackendRuntimeStartupError extends Error {
  constructor(
    readonly startupFailure: unknown,
    readonly cleanupFailure: unknown
  ) {
    super('App Server Backend 启动失败，且已启动资源未能完整收口');
    this.name = 'BackendRuntimeStartupError';
  }

  /** 启动失败的说明按原始失败归类，收口失败只追加在诊断里。 */
  get cause(): unknown {
    return this.startupFailure;
  }
}

/** 插件按原因给出不同的恢复办法：停启、重新安装，还是换短目录后重启。 */
function classifyQdrantStartupFailure(error: unknown): QdrantRuntimeUnavailableReason {
  // 运行时组件缺失或复核失败（QdrantRuntimeMissingError）：停启无法恢复，插件要提示重新安装。
  if (error instanceof Error && error.name === 'QdrantRuntimeMissingError') return 'runtime-missing';
  if (error instanceof QdrantDataDirectoryTooLongError) return 'data-directory-too-long';
  return 'startup-failed';
}

/**
 * App Server Backend 服务生命周期协调器
 *
 * @description
 * 只负责：
 * 1. 协调各模块的生命周期
 * 2. 提供统一的服务访问接口
 * 3. 按 App owner 合同收口命令、Sandbox、队列与 Qdrant
 */
export class BackendRuntimeOwner {
  private readonly apiServer: ApiServer;
  private readonly serviceInitializer: ServiceInitializer;
  private port: number | null = null;
  private isRunning = false;

  // 服务实例
  private services: InitializedServices | null = null;
  private routeConfigurationResult: RouteConfigurationResult | null = null;
  private delegations: ConversationDelegationRuntime | null = null;
  private inbox: { instance: ProjectInbox; stop: () => void } | null = null;
  private scheduledTasks: ScheduledTasks | null = null;
  private scheduledScheduler: ScheduledTaskSchedulerLifecycle | null = null;
  private commentAgentRuns: { readonly runs: CommentAgentRuns; readonly subscribe: (listener: () => void) => () => void } | null = null;
  private conversationAttention: ConversationAttentionControl | null = null;
  private markdownRevisionSettings: MarkdownRevisionSettingsPort | null = null;
  private userCustomizations: UserCustomizations | null = null;
  private commandOwnerLifecycle: CommandAppOwnerLifecyclePort | null = null;
  private commandAppOwnerEnded = false;
  private providerModelSynchronization: ProviderModelSynchronizationLifecycle | null = null;
  private sandboxOwnerLifecycle: SandboxAppOwnerLifecyclePort | null = null;
  private sandboxAppOwnerEnded = false;
  private agentRunActivity: ForegroundAgentRunActivityPort | null = null;
  private projectDeletion: ProjectDeletionUseCasePort | null = null;
  private claimRevocationCancel: CancelClaimRevocationRun | null = null;
  private pluginRemoteWork: PluginRemoteWork | null = null;
  private shutdownSettlement: Promise<void> | null = null;

  // Qdrant服务管理
  private qdrantManager: QdrantManager | null = null;
  private vectorRuntime: OnDemandQdrantRuntime | null = null;
  private disposeVectorFactory: (() => void) | null = null;

  constructor(
    private readonly qdrantProcessRuntime: QdrantProcessRuntime,
    private readonly launchOwnedPipeProcess: LaunchOwnedPipeProcess,
    queueWorkerRuntime: QueueWorkerRuntime,
    runtimePathRoots: RuntimePathRoots,
    applicationVersion: string,
    databaseStartupProgress?: DatabaseStartupProgressPort
  ) {
    this.apiServer = new ApiServer();
    this.serviceInitializer = new ServiceInitializer(
      queueWorkerRuntime,
      runtimePathRoots,
      applicationVersion,
      databaseStartupProgress
    );
    this.setupApiServer();
  }

  /**
   * 设置API服务器
   */
  private setupApiServer(): void {
    this.apiServer.setupMiddleware();
  }

  /**
   * 启动服务
   * @param config 服务配置
   * @returns 服务端口号
   */
  async start(config: AppServerBackendConfiguration): Promise<number> {
    if (this.shutdownSettlement) {
      throw new Error('App Server Backend 正在停止，请等待 Linnya 完成退出');
    }
    if (this.commandAppOwnerEnded || this.sandboxAppOwnerEnded) {
      throw new Error('当前 Linnya 进程的 App 运行时已经结束，请重新启动 Linnya');
    }
    if (!this.isRunning && (this.disposeVectorFactory || this.vectorRuntime || this.qdrantManager || this.services)) {
      throw new Error('上一次后端生命周期尚未收口，请重新停止服务后再启动');
    }
    console.log(
      '[Backend Service] 🚀 start() method called with config:',
      JSON.stringify(config, null, 2)
    );

    if (this.isRunning) {
      console.log('[Backend Service] Service is already running on port:', this.port);
      if (this.port === null) throw new Error('Backend Service 运行状态缺少监听端口');
      return this.port;
    }

    try {
      console.log('[Backend Service] 🚀 开始服务初始化...');

      // 每次插件重新启用都有新的按需 owner，故障缓存不跨 activation 复用。
      this.disposeVectorFactory = registerPluginVectorRuntimeFactory((pluginId) => {
        if (this.vectorRuntime) throw new Error('上一份向量服务尚未停止');
        const runtime = createOnDemandQdrantRuntime({
          start: () => this.startVectorStore(config, pluginId),
          stop: async () => {
            await this.qdrantManager?.stop();
            this.qdrantManager = null;
          },
        });
        this.vectorRuntime = runtime;
        return {
          ensureReady: signal => runtime.ensureReady(signal),
          stop: async () => {
            await runtime.stop();
            if (this.vectorRuntime === runtime) this.vectorRuntime = null;
          },
        };
      });
      this.services = await this.serviceInitializer.initializeServices();
      console.log('[Backend Service] ✅ Step 2: Backend services 初始化完成');

      // 启动API服务器
      console.log('[Backend Service] 🌐 Step 4: 启动API服务器...');
      console.log('[Backend Service] 尝试在端口启动API服务器:', config.server.port);
      this.port = await this.apiServer.start(config.server.port, config.server.rendererOrigin);

      this.isRunning = true;
      console.log(`[Backend Service] 🎉 服务启动成功！端口: ${this.port}`);
      return this.port;
    } catch (error) {
      console.error('[Backend Service] 💥 服务启动失败:', error);
      this.isRunning = false;
      try {
        // 初始化器会在返回 services 前启动队列和维护任务；Qdrant 更早启动。
        // 这里复用正式停止顺序，避免失败重试覆盖旧实例后失去进程引用。
        await this.stop();
      } catch (cleanupFailure: unknown) {
        throw new BackendRuntimeStartupError(error, cleanupFailure);
      }
      throw error;
    }
  }

  /**
   * 首次请求无法启动 Qdrant 时收口已拉起的进程，将原因交给该索引操作；不回退到默认地址。
   * 收口本身失败时保留 manager，交给正式停止流程再试一次。
   */
  private async startVectorStore(config: AppServerBackendConfiguration, pluginId?: string): Promise<string> {
    const qdrantManager = new QdrantManager(
      {
        host: config.qdrant.host,
        port: config.qdrant.port,
      },
      this.qdrantProcessRuntime,
      this.launchOwnedPipeProcess,
      pluginId ? resolveRegisteredPluginDataRoot(pluginId) : undefined,
    );
    this.qdrantManager = qdrantManager;
    try {
      await qdrantManager.start();
      console.log('[Backend Service] ✅ Step 1: Qdrant服务启动成功');
      return qdrantManager.getConfig().url;
    } catch (error: unknown) {
      console.error('[Backend Service] ❌ Step 1: Qdrant服务启动失败，知识库本次不可用:', error);
      try {
        await qdrantManager.stop();
        this.qdrantManager = null;
      } catch (stopError: unknown) {
        console.error('[Backend Service] ❌ 收口未启动成功的 Qdrant 时出错:', stopError);
      }
      throw new QdrantRuntimeUnavailableError(
        describeStartupCapabilityFailure('向量库没有启动成功', error),
        classifyQdrantStartupFailure(error),
      );
    }
  }

  /** 本次启动停掉的能力；Backend 未启动时为空。 */
  getStartupCapabilityFailures(): readonly StartupCapabilityFailure[] {
    return this.services?.capabilityFailures ?? [];
  }

  getStartupCapabilityFailure(capability: StartupCapability): StartupCapabilityFailure | null {
    return findStartupCapabilityFailure(this.getStartupCapabilityFailures(), capability);
  }

  /** 停止 App Server Backend 拥有的全部服务。 */
  stop(): Promise<void> {
    if (this.shutdownSettlement) {
      return this.shutdownSettlement;
    }
    if (
      !this.isRunning &&
      !this.services &&
      !this.disposeVectorFactory &&
      !this.vectorRuntime &&
      !this.qdrantManager &&
      !this.commandOwnerLifecycle &&
      !this.sandboxOwnerLifecycle &&
      !this.providerModelSynchronization
    ) {
      return Promise.resolve();
    }

    const stopSettlement = this.stopOnce();
    const trackedStopSettlement = stopSettlement.finally(() => {
      if (this.shutdownSettlement === trackedStopSettlement) {
        this.shutdownSettlement = null;
      }
    });
    this.shutdownSettlement = trackedStopSettlement;
    return trackedStopSettlement;
  }

  private async stopOnce(): Promise<void> {
    console.log('[Backend Service] 🛑 开始停止服务...');
    const failures: unknown[] = [];
    // 收口开始后不再对外报告或暂停 Agent run；Flow 与数据库即将随路由一起释放。
    this.agentRunActivity = null;
    this.projectDeletion = null;
    this.claimRevocationCancel = null;

    const stopStage = async (name: string, stop: () => Promise<void>): Promise<boolean> => {
      try {
        await stop();
        console.log(`[Backend Service] ✅ ${name}已停止`);
        return true;
      } catch (error: unknown) {
        failures.push(error);
        console.error(`[Backend Service] ❌ ${name}停止时出错:`, error);
        return false;
      }
    };

    // 先停止接收新请求，随后命令 owner 才能在没有新 admission 的前提下可信收口。
    // 先同步发出取消，防止 HTTP drain 期间目录刷新继续接单或发起下一轮写入。
    const deliveryStopped = this.delegations?.stop();
    this.delegations = null;
    this.inbox?.stop();
    this.inbox = null;
    const scheduledScheduler = this.scheduledScheduler;
    const scheduledStopped = scheduledScheduler?.stop();
    await stopStage('后台送达', async () => { await deliveryStopped; });
    await stopStage('定时任务', async () => {
      await scheduledStopped;
      this.scheduledScheduler = null;
      this.scheduledTasks = null;
    });
    await stopStage('交给 Agent 的评论', async () => {
      await this.commentAgentRuns?.runs.disconnect();
      this.commentAgentRuns = null;
    });
    this.conversationAttention?.dispose();
    this.conversationAttention = null;
    this.markdownRevisionSettings = null;
    const schemaWorkStopped = this.services?.schemaWorker.stop();
    const startupMaintenanceStopped = this.serviceInitializer.stopStartupMaintenance();
    // 暂存更新中的 CLI 会随下载 owner 的 stop 信号取消，必须在此之前先关闭插件发布。
    // CLI 与 HTTP、命令一同收尾。启动时即接收失败，不能挂到后面再捕获。
    const pluginClisStopped = stopStage('插件 CLI', async () => {
      beginBackendPluginRuntimeShutdown();
      await deactivateStaleBackendPluginClis([]);
    });
    const pluginRemoteWorkStopped = this.pluginRemoteWork?.stop();
    const modelSynchronizationStopped = this.providerModelSynchronization?.stop();
    await stopStage('API服务器', () => this.apiServer.stop());
    await stopStage('启动维护', async () => {
      await startupMaintenanceStopped;
    });
    await stopStage('插件下载', async () => {
      await pluginRemoteWorkStopped;
      this.pluginRemoteWork = null;
    });
    await stopStage('账号模型同步', async () => {
      await modelSynchronizationStopped;
    });
    if (this.commandOwnerLifecycle) {
      const commandOwnerLifecycle = this.commandOwnerLifecycle;
      try {
        await commandOwnerLifecycle.endOwnerAndWait();
        this.commandOwnerLifecycle = null;
        console.log('[Backend Service] ✅ 命令运行时已停止');
      } catch (error: unknown) {
        failures.push(error);
        console.error('[Backend Service] ❌ 命令运行时停止时出错:', error);
      } finally {
        // scope 会在等待进程收口前同步结束全局 approval host；即使 drain 失败也不可重开。
        this.commandAppOwnerEnded = true;
      }
    }

    if (this.sandboxOwnerLifecycle) {
      const sandboxOwnerLifecycle = this.sandboxOwnerLifecycle;
      try {
        await sandboxOwnerLifecycle.endOwnerAndWait();
        this.sandboxOwnerLifecycle = null;
        console.log('[Backend Service] ✅ Sandbox 运行时已停止');
      } catch (error: unknown) {
        failures.push(error);
        console.error('[Backend Service] ❌ Sandbox 运行时停止时出错:', error);
      } finally {
        // Sandbox scope 的 App owner 一旦开始收口就不能再接收任务；失败只允许重试收口。
        this.sandboxAppOwnerEnded = true;
      }
    }

    // 两类 App owner 已经收口后再停 worker，避免退出期间后台 owner 交叉产生新工作。
    await stopStage('字段管理线程', async () => { await schemaWorkStopped; });
    await stopStage('后台任务队列', () => QueueManager.getInstance().shutdown());
    // 未能确认 CLI 已收尾时不能移除它仍在使用的资源，由后续注册表收口重试。
    const pluginsStopped = await pluginClisStopped
      && await stopStage('插件运行资源', stopBackendPluginRuntimeEffects);

    // 冷态不会创建进程；启动中的进程结算并收口后才允许后端退出。
    if (this.vectorRuntime) {
      const vectorRuntime = this.vectorRuntime;
      if (await stopStage('Qdrant服务', () => vectorRuntime.stop())) this.vectorRuntime = null;
    }

    if (pluginsStopped && !this.vectorRuntime) {
      this.disposeVectorFactory?.();
      this.disposeVectorFactory = null;
    }

    // 清理状态
    this.isRunning = false;
    this.port = null;
    this.services = null;
    this.routeConfigurationResult = null;

    if (failures.length > 0) {
      throw new BackendRuntimeShutdownError(failures);
    }

    console.log('[Backend Service] 🏁 服务已完全停止');
  }

  /**
   * 重启服务
   * @param config 新的配置
   */
  async restart(config: AppServerBackendConfiguration): Promise<number> {
    if (
      this.commandOwnerLifecycle ||
      this.sandboxOwnerLifecycle ||
      this.commandAppOwnerEnded ||
      this.sandboxAppOwnerEnded
    ) {
      // App owner 结束后不可逆；旧 restart 也不会重新配置 routes 和生产 runtime。
      // 因此必须在 stop 前明确拒绝，不能先杀掉一个可用后端再启动半套服务。
      throw new Error('App 运行时启用后不支持进程内重启，请重新启动 Linnya');
    }
    await this.stop();
    return this.start(config);
  }

  /**
   * 获取当前端口
   */
  getPort(): number | null {
    return this.port;
  }

  /** 最后窗口只需要知道是否会终止真实命令，不应取得 Commands owner 或进程身份。 */
  hasExecutingCommands(): boolean {
    return this.commandOwnerLifecycle?.hasExecutingCommands() ?? false;
  }

  /** 知识库摄入队列是否还有待处理或执行中的任务；Backend 未就绪或正在收口时为 false。 */
  hasActiveKnowledgeIngestion(): boolean {
    if (!this.services || this.shutdownSettlement) return false;
    // wire 的历史字段仍叫 knowledge_ingestion_active；来源已变为正式插件活动聚合。
    return this.services.schemaWorker.hasActiveWork() || hasActiveBackendPluginWork() || QueueManager.getInstance().hasActiveTasks();
  }

  /** Agent runtime 在会话路由装配后才注册；此前没有可报告的前台 run。 */
  async listActiveAgentRuns() {
    return this.agentRunActivity ? this.agentRunActivity.listActive() : [];
  }

  async pauseActiveAgentRuns(): Promise<ForegroundAgentRunPauseSettlement> {
    this.scheduledScheduler?.expectAppExitPause();
    return this.agentRunActivity
      ? this.agentRunActivity.pauseAll()
      : EMPTY_AGENT_RUN_PAUSE_SETTLEMENT;
  }

  getToken(): string {
    return this.apiServer.getToken();
  }

  setRouteConfigurationResult(result: RouteConfigurationResult): void {
    this.routeConfigurationResult = result;
  }

  registerDelegations(runtime: ConversationDelegationRuntime): void {
    this.delegations = runtime;
  }
  getConversationDelivery() { return this.delegations?.delivery; }
  getConversationDelegationReader() { return this.delegations?.reader; }
  startConversationDelivery(): void { this.delegations?.start(); }

  registerInbox(instance: ProjectInbox, stop: () => void): void {
    if (this.inbox) throw new Error('Inbox already registered');
    this.inbox = { instance, stop };
  }

  getInbox(): ProjectInbox | null { return this.inbox?.instance ?? null; }

  registerScheduledTasks(tasks: ScheduledTasks, lifecycle: ScheduledTaskSchedulerLifecycle): void {
    if (this.scheduledScheduler) throw new Error('Scheduled task lifecycle already registered');
    this.scheduledTasks = tasks;
    this.scheduledScheduler = lifecycle;
  }

  getScheduledTasks(): ScheduledTasks | null { return this.scheduledTasks; }
  registerConversationAttention(control: ConversationAttentionControl): void {
    if (this.conversationAttention) throw new Error('Conversation attention control already registered');
    this.conversationAttention = control;
  }
  getConversationAttention(): ConversationAttentionControl | null { return this.conversationAttention; }
  registerMarkdownRevisionSettings(settings: MarkdownRevisionSettingsPort): void {
    this.markdownRevisionSettings = settings;
  }
  getMarkdownRevisionSettings() { return this.markdownRevisionSettings; }

  registerUserCustomizations(services: UserCustomizations): void {
    if (this.userCustomizations) throw new Error('User customizations already registered');
    this.userCustomizations = services;
  }

  getUserCustomizations(): UserCustomizations {
    if (!this.userCustomizations) throw new Error('User customizations not initialized');
    return this.userCustomizations;
  }
  startScheduledTasks(): void { this.scheduledScheduler?.start(); }
  async countActiveScheduledRuns(): Promise<number> { return await this.scheduledScheduler?.activeCount() ?? 0; }

  registerCommentAgentRuns(runs: CommentAgentRuns, subscribe: (listener: () => void) => () => void): void {
    if (this.commentAgentRuns) throw new Error('Comment agent runs already registered');
    this.commentAgentRuns = { runs, subscribe };
  }

  getCommentAgentRuns(): CommentAgentRuns | null { return this.commentAgentRuns?.runs ?? null; }
  startCommentAgentRuns(): void { this.commentAgentRuns?.runs.connect(this.commentAgentRuns.subscribe); }

  registerProviderModelSynchronization(lifecycle: ProviderModelSynchronizationLifecycle): void {
    if (this.providerModelSynchronization) {
      throw new Error('当前 App owner 已注册账号模型同步');
    }
    this.providerModelSynchronization = lifecycle;
  }

  startProviderModelSynchronization(): void {
    this.providerModelSynchronization?.start();
  }

  registerCommandOwnerLifecycle(lifecycle: CommandAppOwnerLifecyclePort): void {
    if (this.commandAppOwnerEnded) {
      throw new Error('当前 Linnya 进程的命令运行时已经结束，不能注册新的 owner');
    }
    if (this.commandOwnerLifecycle && this.commandOwnerLifecycle !== lifecycle) {
      throw new Error('当前 App owner 已注册另一套命令运行时');
    }
    this.commandOwnerLifecycle = lifecycle;
  }

  registerAgentRunActivity(activity: ForegroundAgentRunActivityPort): void {
    if (this.agentRunActivity && this.agentRunActivity !== activity) {
      throw new Error('当前 App owner 已注册另一套 Agent run 活动端口');
    }
    this.agentRunActivity = activity;
  }

  registerPluginRemoteWork(work: PluginRemoteWork): void {
    if (this.pluginRemoteWork && this.pluginRemoteWork !== work) {
      throw new Error('当前 App owner 已注册另一套插件下载');
    }
    this.pluginRemoteWork = work;
  }

  registerProjectDeletion(deletion: ProjectDeletionUseCasePort): void {
    this.projectDeletion = deletion;
  }

  getProjectDeletion(): ProjectDeletionUseCasePort {
    if (!this.projectDeletion) throw new Error('Project deletion lifecycle is not initialized');
    return this.projectDeletion;
  }

  registerClaimRevocationCancel(cancel: CancelClaimRevocationRun): void {
    this.claimRevocationCancel = cancel;
  }

  getClaimRevocationCancel(): CancelClaimRevocationRun {
    if (!this.claimRevocationCancel) throw new Error('Claim revocation cancellation is not initialized');
    return this.claimRevocationCancel;
  }

  registerSandboxOwnerLifecycle(lifecycle: SandboxAppOwnerLifecyclePort): void {
    if (this.sandboxAppOwnerEnded) {
      throw new Error('当前 Linnya 进程的 Sandbox 运行时已经结束，不能注册新的 owner');
    }
    if (this.sandboxOwnerLifecycle && this.sandboxOwnerLifecycle !== lifecycle) {
      throw new Error('当前 App owner 已注册另一套 Sandbox 运行时');
    }
    this.sandboxOwnerLifecycle = lifecycle;
  }

  markCommandAppOwnerEnded(): void {
    this.commandAppOwnerEnded = true;
  }

  markConversationRuntimeAppOwnerEnded(): void {
    // 路由装配失败时，上层编排已经结束两个 scope，但它们可能尚未来得及注册到本管理器。
    // 两个 owner 必须一起冻结，否则当前进程可能重开一套缺少 Commands 或 Sandbox 的运行时。
    this.commandAppOwnerEnded = true;
    this.sandboxAppOwnerEnded = true;
  }

  getRouteConfigurationResult(): RouteConfigurationResult | null {
    return this.routeConfigurationResult;
  }

  /**
   * 检查服务是否运行中
   */
  isServiceRunning(): boolean {
    return this.isRunning;
  }

  /**
   * 获取服务实例
   */
  getServices() {
    if (!this.services) {
      return {
        transcriptionService: null,
        databaseService: null,
      };
    }

    return {
      transcriptionService: this.services.transcriptionService,
      databaseService: this.services.databaseService,
    };
  }

  /**
   * [新增] 返回 ApiServer 实例
   */
  getApiServer(): ApiServer {
    return this.apiServer;
  }
}

/**
 * 全局服务管理器单例
 */
let instance: BackendRuntimeOwner | null = null;
let instanceQdrantProcessRuntime: QdrantProcessRuntime | null = null;
let instanceLaunchOwnedPipeProcess: LaunchOwnedPipeProcess | null = null;
let instanceQueueWorkerRuntime: QueueWorkerRuntime | null = null;
let instanceRuntimePathRoots: RuntimePathRoots | null = null;
let instanceApplicationVersion: string | null = null;

/** App owner 关闭阶段只读取既有实例；未开始 Backend 时 shutdown 必须是幂等空操作。 */
export function getExistingBackendRuntimeOwner(): BackendRuntimeOwner | null {
  return instance;
}

/**
 * 获取服务管理器的单例实例
 */
export function getBackendRuntimeOwner(
  qdrantProcessRuntime?: QdrantProcessRuntime,
  launchOwnedPipeProcess?: LaunchOwnedPipeProcess,
  queueWorkerRuntime?: QueueWorkerRuntime,
  runtimePathRoots?: RuntimePathRoots,
  applicationVersion?: string,
  databaseStartupProgress?: DatabaseStartupProgressPort
): BackendRuntimeOwner {
  if (!instance) {
    if (
      !qdrantProcessRuntime ||
      !launchOwnedPipeProcess ||
      !queueWorkerRuntime ||
      !runtimePathRoots ||
      !applicationVersion
    ) {
      throw new Error(
        'BackendRuntimeOwner 首次创建缺少 Qdrant runtime、process owner、Queue Worker runtime、Runtime path roots 或 application version'
      );
    }
    instance = new BackendRuntimeOwner(
      qdrantProcessRuntime,
      launchOwnedPipeProcess,
      queueWorkerRuntime,
      runtimePathRoots,
      applicationVersion,
      databaseStartupProgress
    );
    instanceQdrantProcessRuntime = qdrantProcessRuntime;
    instanceLaunchOwnedPipeProcess = launchOwnedPipeProcess;
    instanceQueueWorkerRuntime = queueWorkerRuntime;
    instanceRuntimePathRoots = runtimePathRoots;
    instanceApplicationVersion = applicationVersion;
  } else if (
    (qdrantProcessRuntime && qdrantProcessRuntime !== instanceQdrantProcessRuntime) ||
    (launchOwnedPipeProcess && launchOwnedPipeProcess !== instanceLaunchOwnedPipeProcess) ||
    (queueWorkerRuntime && queueWorkerRuntime !== instanceQueueWorkerRuntime) ||
    (runtimePathRoots && runtimePathRoots !== instanceRuntimePathRoots) ||
    (applicationVersion && applicationVersion !== instanceApplicationVersion)
  ) {
    throw new Error(
      'BackendRuntimeOwner 已绑定另一份 Qdrant runtime、process owner、Queue Worker runtime、Runtime path roots 或 application version'
    );
  }
  return instance;
}

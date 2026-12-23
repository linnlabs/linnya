/**
 * @file src/app-hosts/linnya/adapters/flow/flow.agent-runner.service.ts
 * @description Agent 运行服务（Agent Runner Service）
 *
 * 功能 (What):
 * 完整地执行一次 Agent 运行，包括：
 * - 使用 GraphExecutor 驱动状态图执行
 * - 通过 RuntimeEvent publisher 统一发布与持久化运行事实
 * - 处理摘要回调
 */

import { Logger } from 'src/shared/logger';
import type { PendingUserInputRegistry } from './pending-user-inputs/pendingUserInputRegistry';
import { linnyaFenceRegistry } from '../../context/agent/registerLinnyaFences';
import type { ConversationDeliveryStore } from '../persistence/conversation-delivery';
import { bindPendingNotifications } from './agent-runner/bindPendingNotifications';
import type { ClaimRevocationNoticeStore } from '../persistence/claim-revocation-notices';
import { clearDocumentReferenceMarkdownReader } from 'src/plugin-sdk/backend/documentReferences';
import {
  generateRuntimeEventId,
  generateToolCallId,
  type ContextUsageSnapshot,
  toSerializableJsonRecord,
  SerializableJsonRecord,
} from '@linnlabs/linnkit/contracts';
import type { RoutedRuntimeEvent } from '@linnlabs/linnkit/contracts';
import { graph } from '@linnlabs/linnkit/runtime-kernel';
import { FlowExecutionResult } from 'src/app-hosts/linnya/adapters/flow/flow.schemas';
import {
  createSseSummarizationRealtimePort,
  createSummarizationCallbacks,
} from 'src/app-hosts/linnya/adapters/flow/agent-runner/summarizationEventEmitter';
import { prepareRunBootstrap } from 'src/app-hosts/linnya/adapters/flow/agent-runner/runBootstrapper';
import { assembleExecutionPolicy } from 'src/app-hosts/linnya/adapters/flow/agent-runner/executionPolicyAssembler';
import {
  createRuntimeEventToolContextHostPorts,
  createToolContext,
  type ToolContextHostServices,
} from 'src/app-hosts/linnya/adapters/context-injection/toolContextFactory';
import { SqliteSubrunTraceHistoryProjector } from 'src/app-hosts/linnya/adapters/persistence/subrun-trace-history/sqliteSubrunTraceHistoryProjector';
import {
  finalizeFailedRun,
  finalizeSuccessfulRun,
} from 'src/app-hosts/linnya/adapters/flow/agent-runner/runFinalizer';
import { RunLifecycleCoordinator } from 'src/app-hosts/linnya/adapters/flow/agent-runner/runLifecycleCoordinator';
import { resolveExecutionUserMessageId } from 'src/app-hosts/linnya/adapters/flow/agent-runner/functions/resolveExecutionUserMessageId';
import {
  createExecutionSettlement,
  publishRunFailureFact,
  resolveExecutionPauseReason,
} from 'src/app-hosts/linnya/adapters/flow/execution-settlement';
import { runWithAgentAuditScope } from 'src/app-hosts/linnya/adapters/flow/agent-runner/runAuditScope';
import { recordRootRunTranscript } from 'src/app-hosts/linnya/adapters/flow/agent-runner/runAuditTranscript';
import type {
  FlowAgentRunExecution,
  FlowAgentRunRequest,
  FlowRunInputPreparation,
} from 'src/app-hosts/linnya/adapters/flow/flow.runner-handoff';
import type { WorkspaceMutationPublisher } from 'src/features/workspace/definitions/workspaceMutationPublisher';
import type { RegisteredChildRunInvokerPort } from 'src/app-hosts/linnya/adapters/child-runs/registeredSubagentInvoker';
import type { LinnyaRunCostCollector } from 'src/app-hosts/linnya/adapters/token-accounting';
import type { CommandPermissionSettingsPort } from 'src/domains/commands/ports';
import type { ToolContext } from 'src/tools/types';
import type {
  CommandPermissionLevel,
  ConversationCommandPermissionSelection,
} from '@app/schemas/commands';
import { resolveCommandRunPermissionContext } from 'src/app-hosts/linnya/adapters/context-injection/commandRunPermissionContextBinding';
import { CommandAgentRunIdSchema, CommandConversationIdSchema } from '@app/schemas/commands';
import type { ShellToolRuntimePort } from 'src/app-hosts/linnya/adapters/commands/shell-runtime/definitions';
import type { CoreCliToolRuntimePort } from 'src/app-hosts/linnya/application/core-cli-tool';
import type { PluginCliToolRuntimePort } from 'src/app-hosts/linnya/application/plugin-cli-tool';
import type { PhysicalFileReaderPort } from 'src/app-hosts/linnya/application/file-read';
import type { ConversationWorkDirectoryAdmissionPort } from 'src/app-hosts/linnya/application/conversation-lifecycle';
import type {
  CommandAgentRunEndBarrier,
  CommandAgentRunLifecyclePort,
} from 'src/app-hosts/linnya/adapters/commands/process-owner';
import { freezeAgentRunInput } from '../../agent-registry/freezeAgentRunInput';
import { findRegisteredAgentDefinitionByPromptKey } from '../../agent-registry/agentDefinitionResolver';
import { resolveModelIdFromPolicy } from '../../agent-registry/modelPolicyResolver';
import { modelCatalog } from 'src/domains/model-catalog';
import { createDefaultModelResolver } from '../runtime-assembly/graphRuntimeFactory';
import {
  RunDescriptorSchema,
  type RunDescriptor,
  type RunDescriptorStore,
  type ExecutionCheckpointBindings,
} from '../../application/run-resumption';
import { captureRuntimeCompatibility } from '../../application/run-resumption/functions/runtimeCompatibility';
import { decideUnsettledToolRetry } from '../../application/run-resumption/functions/decideUnsettledToolRetry';
import { runCompletesWithoutModel } from '../../application/run-resumption/functions/runCompletesWithoutModel';
import { createRunToolRecoveryPort } from '../../application/run-resumption/functions/createRunToolRecoveryPort';
import { SqliteToolResultReceipts } from '../persistence/execution-commit';
import { resolveAuthorizedHostToolCall } from '../context-injection/resolveAuthorizedHostToolCall';
import { resolveFixedMarkdownReadScope } from './agent-runner/resolveFixedMarkdownReadScope';

const logger = new Logger('AgentRunnerService');
type GraphExecutor = graph.GraphExecutor;

function commandPermissionCapForPromptKey(
  promptKey: string,
): CommandPermissionLevel | undefined {
  return findRegisteredAgentDefinitionByPromptKey(promptKey)?.config?.commandPermissionCap;
}

export interface AgentRunnerRuntimePort {
  readonly recovery?: {
    readonly bindings: ExecutionCheckpointBindings;
    readonly checkpointer: graph.Checkpointer;
    readonly descriptors: RunDescriptorStore;
    readonly releaseTerminalRun: (runId: string) => Promise<void>;
  };
  readonly costCollector: LinnyaRunCostCollector;
  /** 前台运行的待送达插话；子运行不经过本服务，不接收插话。 */
  readonly pendingUserInputs?: Pick<PendingUserInputRegistry, 'portFor'>;
  readonly deliveries?: Pick<ConversationDeliveryStore, 'pending'>;
  readonly claimRevocationNotices?: Pick<ClaimRevocationNoticeStore, 'pending'>;
  readonly registeredChildRunInvoker: RegisteredChildRunInvokerPort;
  readonly commandPermissionSettings: CommandPermissionSettingsPort;
  readonly readConversationCommandPermission?: (conversationId: string) => ConversationCommandPermissionSelection;
  readonly workspaceMutationPublisher: WorkspaceMutationPublisher;
  readonly readMarkdownRevisionSettings?: ToolContext['readMarkdownRevisionSettings'];
  readonly physicalFileReader?: PhysicalFileReaderPort;
  readonly conversationWorkDirectoryAdmission?: ConversationWorkDirectoryAdmissionPort;
  readonly managedImageIngress?: ToolContext['managedImageIngress'];
  readonly toolResultAssetClaims?: ToolContext['toolResultAssetClaims'];
  readonly commandRuntime:
    | { readonly kind: 'disabled' }
    | {
        readonly kind: 'enabled';
        readonly shellToolRuntime: ShellToolRuntimePort;
        readonly pluginCliToolRuntime: PluginCliToolRuntimePort;
        readonly coreCliToolRuntime: CoreCliToolRuntimePort;
        readonly agentRunLifecycle: CommandAgentRunLifecyclePort;
      };
}

/**
 * @class AgentRunnerService
 */
export class AgentRunnerService {
  /**
   * 构造函数
   *
   * @param {GraphExecutor} engine - 图执行引擎，用于驱动Agent模式的状态图执行
   * @param databaseService - 当前工作区连接的读取端口，供 Workspace 类工具使用
   */
  constructor(
    private readonly engine: GraphExecutor,
    private readonly databaseService: ToolContextHostServices['databaseService'],
    private readonly runtime: AgentRunnerRuntimePort
  ) {}

  /**
   * 执行Agent模式的完整对话流程
   *
   * Agent模式会使用GraphExecutor来驱动状态图执行，支持工具调用、多轮对话和摘要功能。
   *
   * @param {FlowAgentRunRequest} runRequest - 单次 run 的显式 handoff contract
   * @returns {FlowAgentRunExecution} 同步返回 RunHandle，异步返回执行结果
   */
  run(runRequest: FlowAgentRunRequest): FlowAgentRunExecution {
    const result = this.execute(runRequest);
    return {
      handle: runRequest.runHandle,
      result,
      then: (onfulfilled, onrejected) => result.then(onfulfilled, onrejected),
    };
  }

  async discardCheckpoint(runId: string, conversationId: string): Promise<void> {
    clearDocumentReferenceMarkdownReader(this.databaseService.getDb(), JSON.stringify([conversationId, runId]));
    if (this.runtime.recovery) {
      await this.runtime.recovery.releaseTerminalRun(runId);
      return;
    }
    await this.engine.clearCheckpoint(runId);
  }

  async readCheckpointRevision(runId: string): Promise<number | null> {
    const checkpoint = await this.engine.peekCheckpoint(runId);
    if (!checkpoint) {
      if (await this.runtime.recovery?.descriptors.hasCommittedCheckpoint(runId)) {
        throw new Error(
          'Committed run checkpoint is missing; refusing to restart the original task'
        );
      }
      return null;
    }
    if (!checkpoint.executionStatus || checkpoint.revision === undefined) {
      throw new Error('Run checkpoint does not support durable continuation');
    }
    return checkpoint.revision;
  }

  /** 接纳前物化一次；没有副作用工具或 Provider 调用，持久失败时不能给用户发送接纳回执。 */
  async prepareRecoveryInputs(input: FlowRunInputPreparation): Promise<RunDescriptor> {
    const bootstrap = await prepareRunBootstrap({
      databaseService: this.databaseService,
      conversationId: input.conversationId,
      turnId: input.turnId,
      runId: input.runId,
      request: input.request,
    });
    const explicitModelId =
      typeof input.options?.model_id === 'string' && input.options.model_id.length > 0
        ? input.options.model_id
        : undefined;
    const definition = findRegisteredAgentDefinitionByPromptKey(bootstrap.finalReq.promptKey);
    // 只检查来自 Agent 定义的固定模型：调用方显式传了 model_id 时仍以调用方为准，不改其它 Agent 的行为。
    const fixedModelId = explicitModelId === undefined
      ? resolveModelIdFromPolicy(definition?.config?.modelPolicy, {})
      : undefined;
    if (fixedModelId !== undefined && modelCatalog.getModel(fixedModelId) === undefined) {
      const agentName =
        definition?.displayName?.trim() || definition?.id || bootstrap.finalReq.promptKey;
      throw new Error(
        `Agent "${agentName}" 的固定模型 "${fixedModelId}" 不可用（已删除或已停用）；请修改这个 Agent 的模型设置。`
      );
    }
    const requestedModelId = bootstrap.finalReq.modelId ?? bootstrap.finalReq.model_id;
    // 不请求模型的运行不挑默认模型：没配置任何聊天模型的安装里，外部命令的直接调用也要能被接纳。
    // 调用方显式指定了模型时照常记录；其余运行没有可用模型就在这里失败，不发接纳回执。
    const modelId = requestedModelId === undefined && runCompletesWithoutModel(input.options)
      ? undefined
      : createDefaultModelResolver().resolveModelId(requestedModelId);
    const request = freezeAgentRunInput({ ...bootstrap.finalReq, modelId, model_id: modelId });
    const policy = assembleExecutionPolicy({
      request,
      options: input.options,
      newEvents: input.newEvents,
    });
    const commandPermission = resolveCommandRunPermissionContext({
      runOwner: input,
      executionKind: 'start',
      rootAgentRunId: CommandAgentRunIdSchema.parse(
        bootstrap.finalRunContext.rootRunId ?? input.runId
      ),
      settingsPort: this.runtime.commandPermissionSettings,
      readConversation: this.runtime.readConversationCommandPermission?.bind(undefined, input.conversationId),
      permissionCap: definition?.config?.commandPermissionCap,
    });
    const toolContextPatch = SerializableJsonRecord.parse(bootstrap.toolContextPatch);
    const scope = resolveFixedMarkdownReadScope({
      request,
      options: input.options,
      db: this.databaseService.getDb(),
    });
    return RunDescriptorSchema.parse({
      schemaVersion: 1,
      runId: input.runId,
      conversationId: input.conversationId,
      turnId: input.turnId,
      createdAt: Date.now(),
      agentSpec: input.agentSpec,
      request,
      options: input.options && { ...input.options, conversationHistory: undefined },
      historyEventIds: input.history.map(event => event.id),
      incomingEventIds: input.newEvents.map(event => event.id),
      runContext: {
        ...bootstrap.finalRunContext,
        tags: toSerializableJsonRecord(bootstrap.finalRunContext.tags),
      },
      toolContextPatch,
      executorLocal: policy.executorLocal,
      commandPermission,
      compatibility: captureRuntimeCompatibility(request.promptKey, modelId, { scope }),
    });
  }

  private async execute(runRequest: FlowAgentRunRequest): Promise<FlowExecutionResult> {
    const {
      conversationId,
      turnId,
      request: enrichedReq,
      history,
      newEvents,
      options,
      hostPorts,
      runHandle,
      execution,
    } = runRequest;
    const signal = runHandle.signal;
    const { sequencer, realtimeSink, runtimeEventSink } = hostPorts;
    const executionStartedAtMs = Date.now();
    const openingNotificationId = runRequest.recoveryInputs?.deliveryEventIds?.[0];
    const userMessageId = openingNotificationId ? undefined : resolveExecutionUserMessageId(history, newEvents);
    const lifecycleCoordinator = new RunLifecycleCoordinator({
      executionId: sequencer.getExecutionId(),
      conversationId,
      turnId,
      options,
      signal,
      ...(userMessageId ? { userMessageId } : {}),
      ...(openingNotificationId ? { openingNotificationId } : {}),
    });
    const steers = this.runtime.pendingUserInputs?.portFor(runHandle.runId);
    const notices = this.runtime.claimRevocationNotices;
    const recoveryInputs = runRequest.recoveryInputs;
    const deliveries = this.runtime.deliveries;
    const notifications = (notices || deliveries) && hostPorts.executionCheckpointPort && recoveryInputs
      && recoveryInputs.options?.run_lane !== 'auxiliary' && recoveryInputs.options?.event_visibility !== 'none'
      && !runCompletesWithoutModel(recoveryInputs.options)
      ? bindPendingNotifications(start => [
          // 送达排在前面：它可能是开启这一轮的那条提醒，前面不能再有本轮的其他行。
          ...(deliveries?.pending(recoveryInputs, start) ?? []),
          ...(notices?.pending(conversationId, runHandle.runId) ?? []),
        ])
      : undefined;
    const scopedRuntimeEventSink: graph.RuntimeEventSink = (event, source) =>
      runtimeEventSink(lifecycleCoordinator.enrichRuntimeEvent(event), source);
    const runtimeEventCommitPort = hostPorts.runtimeEventCommitPort;
    const scopedRuntimeEventCommitPort: graph.RuntimeEventCommitPort | undefined =
      runtimeEventCommitPort
        ? async (event, source) => {
            await runtimeEventCommitPort(lifecycleCoordinator.enrichRuntimeEvent(event), source);
          }
        : undefined;
    const executionSettlement = createExecutionSettlement(
      {
        conversationId,
        turnId,
        executionId: sequencer.getExecutionId(),
        executionStartedAtMs,
        ...(userMessageId ? { userMessageId } : {}),
      },
      {
        publishRuntimeEvent: scopedRuntimeEventSink,
        drainPersistence: hostPorts.drainPersistence,
        runHandle,
        readRunIterationsUsed: async () => (await runHandle.meta()).iterationsUsed,
        clearCheckpoint: runId => this.discardCheckpoint(runId, conversationId),
        releaseRunResources: runId => {
          this.runtime.costCollector.release(runId);
          clearDocumentReferenceMarkdownReader(this.databaseService.getDb(), JSON.stringify([conversationId, runId]));
        },
        now: () => Date.now(),
      }
    );

    logger.info(`Running Agent mode for conversation ${conversationId}`);
    const summarizationCallbacks = createSummarizationCallbacks({
      conversationId,
      turnId,
      runId: runHandle.runId,
      executionId: sequencer.getExecutionId(),
      realtimePort: createSseSummarizationRealtimePort(realtimeSink),
    });
    let commandAgentRunId: ReturnType<typeof CommandAgentRunIdSchema.parse> | undefined;
    let commandCleanup: Promise<void> | undefined;
    let commandRunEndBarrier: CommandAgentRunEndBarrier | undefined;
    let settlementContextUsage: ContextUsageSnapshot | undefined;
    let executionStepCount: number | undefined;
    let runIterationsUsed: number | undefined;
    let publishedRuntimeFailureFact: graph.RuntimeFailureFact | undefined;
    const checkpointRecovery = this.runtime.recovery;
    const releaseCheckpointBinding = checkpointRecovery?.bindings.bind(
      runHandle.runId,
      hostPorts.executionCheckpointPort ?? {
        // persist=false 的内部任务没有事件事务；仍复用同一个临时 checkpoint owner，终态即释放。
        commit: (key, state) => checkpointRecovery.checkpointer.save(key, state),
      }
    );

    const endCommandAgentRun = (): Promise<void> => {
      if (!commandAgentRunId || this.runtime.commandRuntime.kind !== 'enabled') return Promise.resolve();
      const lifecycle = this.runtime.commandRuntime.agentRunLifecycle;
      const agentRunId = commandAgentRunId;
      commandCleanup ??= lifecycle.endAgentRun({
        conversationId: CommandConversationIdSchema.parse(conversationId),
        agentRunId,
      }).then(barrier => { commandRunEndBarrier = barrier; });
      return commandCleanup;
    };
    // Shell 可能正等待插件/模型，不能等 Graph 返回后才通知进程 owner 停止。
    // abort 与正常终态共用同一收口 promise，屏障仍留到最外层执行栈退出。
    const stopCommandsOnAbort = (): void => {
      void endCommandAgentRun().catch(error => logger.error('取消运行时命令进程收口失败', {
        conversationId, agentRunId: commandAgentRunId, error,
      }));
    };

    try {
      // resume 必须使用原 run 注册时冻结的请求，禁止从新请求或历史 metadata 猜 Agent 身份。
      const sessionRequest = execution.kind === 'resume' ? await runHandle.request() : enrichedReq;
      const bootstrap = recoveryInputs
        ? {
            finalReq: recoveryInputs.request,
            finalRunContext: recoveryInputs.runContext,
            toolContextPatch: recoveryInputs.toolContextPatch,
          }
        : await prepareRunBootstrap({
            databaseService: this.databaseService,
            conversationId,
            turnId,
            runId: runHandle.runId,
            request: sessionRequest,
          });
      const finalReq = bootstrap.finalReq;
      const toolContextPatch = bootstrap.toolContextPatch;
      const finalRunContext = bootstrap.finalRunContext;
      commandAgentRunId = CommandAgentRunIdSchema.parse(finalRunContext.runId);
      signal.addEventListener('abort', stopCommandsOnAbort, { once: true });
      if (signal.aborted) stopCommandsOnAbort();
      const commandRunPermission =
        recoveryInputs?.commandPermission ??
        resolveCommandRunPermissionContext({
          runOwner: runHandle,
          executionKind: execution.kind,
          rootAgentRunId: CommandAgentRunIdSchema.parse(
            finalRunContext.rootRunId ?? finalRunContext.runId
          ),
          settingsPort: this.runtime.commandPermissionSettings,
          readConversation: this.runtime.readConversationCommandPermission?.bind(undefined, conversationId),
          permissionCap: commandPermissionCapForPromptKey(finalReq.promptKey),
        });
      /**
       * 统一 Audit Domain 的 run scope。
       *
       * LLM response/stream evidence 只在开发模式显式开启对应
       * `LINNYA_AUDIT_LEVEL` 时经过当前进程唯一的 AuditPort，并由 Audit Domain
       * 负责字段投影和容量限制。上下文身份仅用于审计 scope，不会进入供应商请求体或请求头；
       * 生产环境固定关闭这些高体积输入证据。
       */
      lifecycleCoordinator.configureRunContext(finalRunContext);

      const executeAgentRun = async (): Promise<{
        result: FlowExecutionResult;
        checkpointNodeId: string;
        runIterationsUsed?: number;
        waitUserEvent?: Extract<RoutedRuntimeEvent, { type: 'requires_user_interaction' }>;
      }> => {
        return await runWithAgentAuditScope(
          {
            conversationId,
            runId: finalRunContext.runId,
            traceId: finalRunContext.traceId,
          },
          async () => {
            const executionPolicy = assembleExecutionPolicy({
              request: finalReq,
              options,
              newEvents,
            });
            const { executionStartNode, hostToolCall } = executionPolicy;
            const executorLocal = recoveryInputs?.executorLocal ?? executionPolicy.executorLocal;
            // wire DTO 已在 Flow incoming-events feature 中一次性物化为 RuntimeEvent。
            const runtimeNewEvents = newEvents;
            const initialHistory = [...history, ...runtimeNewEvents];
            const hostToolBootstrap =
              hostToolCall && execution.kind === 'start'
                ? graph.createHostToolCallBootstrap({
                    eventId: generateRuntimeEventId(),
                    conversationId,
                    turnId,
                    toolName: hostToolCall.tool_name,
                    toolCallId: generateToolCallId(),
                    args: hostToolCall.args,
                    history: initialHistory,
                    metadata: lifecycleCoordinator.getMappingContext().metadata,
                    completionMode: hostToolCall.completion_mode,
                  })
                : undefined;
            const publishedHostToolDecision = hostToolBootstrap
              ? scopedRuntimeEventSink(hostToolBootstrap.decisionEvent, 'HostToolCallBootstrap')
              : undefined;
            const executionHistory = publishedHostToolDecision
              ? [...initialHistory, publishedHostToolDecision]
              : initialHistory;
            const originalCheckpoint =
              execution.kind === 'start'
                ? undefined
                : await this.engine.peekCheckpoint(runHandle.runId);
            // 继续运行的请求 history 不含工具过程；Host 权限必须绑定原 checkpoint 的正式决定。
            const hostToolHistory =
              execution.kind === 'start' ? executionHistory : originalCheckpoint?.local?.history;
            if (hostToolCall && !hostToolHistory)
              throw new graph.RunRecoveryBlockedError(
                'Original Host tool-call history is unavailable'
              );
            const toolContext = createToolContext({
              hostServices: {
                databaseService: this.databaseService,
                workspaceMutationPublisher: this.runtime.workspaceMutationPublisher,
                readMarkdownRevisionSettings: this.runtime.readMarkdownRevisionSettings,
                shellToolRuntime:
                  this.runtime.commandRuntime.kind === 'enabled'
                    ? this.runtime.commandRuntime.shellToolRuntime
                    : undefined,
                pluginCliToolRuntime:
                  this.runtime.commandRuntime.kind === 'enabled'
                    ? this.runtime.commandRuntime.pluginCliToolRuntime
                    : undefined,
                coreCliToolRuntime:
                  this.runtime.commandRuntime.kind === 'enabled'
                    ? this.runtime.commandRuntime.coreCliToolRuntime
                    : undefined,
                physicalFileReader: this.runtime.physicalFileReader,
                conversationWorkDirectoryAdmission: this.runtime.conversationWorkDirectoryAdmission,
                managedImageIngress: this.runtime.managedImageIngress,
                toolResultAssetClaims: this.runtime.toolResultAssetClaims,
                commandRunPermission,
                signal,
              },
              hostPorts: createRuntimeEventToolContextHostPorts({
                runtimeEventSink: scopedRuntimeEventSink,
                conversationId,
                turnId,
                registeredChildRunInvoker: this.runtime.registeredChildRunInvoker,
                subrunTraceHistoryProjector: new SqliteSubrunTraceHistoryProjector(
                  this.databaseService.getDb()
                ),
              }),
              request: finalReq,
              authorizedHostToolCall: hostToolHistory
                ? resolveAuthorizedHostToolCall(hostToolCall, runHandle.runId, hostToolHistory)
                : undefined,
              runContext: finalRunContext,
              toolContextPatch,
              history: executionHistory,
              conversationId,
              turnId,
            });
            const receipts = recoveryInputs
              ? new SqliteToolResultReceipts(this.databaseService.getDb())
              : undefined;
            toolContext.toolResultReceipts = receipts?.forExecution(
              runHandle.runId,
              sequencer.getExecutionId()
            );

            try {
              const startNode = hostToolBootstrap?.nodeId ?? executionStartNode ?? 'user';
              const checkpointKey = runHandle.runId;
              await runHandle.markRunning({ currentNode: startNode });

              logger.info(`Starting execution from ${startNode} node`);
              // 起点通知由 Graph 随初始断点发布。恢复时只重新装配端口，已送达通知由历史提供。
              const fences = execution.kind === 'start' && (finalReq.currentUserEventId || recoveryInputs?.deliveryEventIds)
                ? notifications?.startFences() : undefined;
              const sessionLocal = {
                request: fences?.length ? { ...finalReq, fences: [...(finalReq.fences ?? []), ...fences] } : finalReq,
                history: executionHistory,
                executorLocal,
                newEvents,
                ...(hostToolBootstrap
                  ? {
                      pendingToolCalls: hostToolBootstrap.localPatch.pendingToolCalls,
                      ...(hostToolBootstrap.localPatch.toolBatchCompletionMode
                        ? {
                            toolBatchCompletionMode:
                              hostToolBootstrap.localPatch.toolBatchCompletionMode,
                          }
                        : {}),
                    }
                  : {}),
                toolContext,
                runtimeEventSink: scopedRuntimeEventSink,
                runtimeEventCommitPort: scopedRuntimeEventCommitPort,
                runtimeFailureFactSink: (failureFact: graph.RuntimeFailureFact) => {
                  publishedRuntimeFailureFact = failureFact;
                },
                summarizationCallbacks,
                conversationId,
                turnId,
                signal,
                toolRecoveryPort: recoveryInputs
                  ? createRunToolRecoveryPort(
                      receipts && {
                        read: (callId, toolName) =>
                          receipts.read(runHandle.runId, callId, toolName),
                      },
                      decideUnsettledToolRetry
                    )
                  : undefined,
                // 运行中插话：一批工具结算后、回到模型前由 Linnkit 取用；暂停后继续与批准后继续同样装配。
                pendingUserInputPort: steers,
                pendingNotificationPort: notifications?.port,
                notificationFenceRegistry: linnyaFenceRegistry,
              };

              logger.info('开始执行 GraphExecutor.runUntilYield');
              if (recoveryInputs && execution.kind === 'resume') {
                if (!originalCheckpoint?.local?.history)
                  throw new Error('Original interaction checkpoint history is unavailable');
                // 响应只追加到等待边界的原历史；不能用请求开始时的 history 丢掉中间工具结果。
                sessionLocal.history = [...originalCheckpoint.local.history, ...runtimeNewEvents];
              }
              const {
                events: graphEvents,
                stepCount,
                checkpoint,
              } = execution.kind === 'continue'
                ? await this.engine.continueSession(checkpointKey, {
                    expectedRevision: execution.expectedCheckpointRevision,
                    capabilities: {
                      signal,
                      toolContext,
                      runtimeEventSink: scopedRuntimeEventSink,
                      runtimeEventCommitPort: scopedRuntimeEventCommitPort,
                      runtimeFailureFactSink: sessionLocal.runtimeFailureFactSink,
                      summarizationCallbacks,
                      toolRecoveryPort: sessionLocal.toolRecoveryPort,
                      pendingUserInputPort: sessionLocal.pendingUserInputPort,
                      pendingNotificationPort: sessionLocal.pendingNotificationPort,
                      notificationFenceRegistry: sessionLocal.notificationFenceRegistry,
                    },
                  })
                : execution.kind === 'resume'
                  ? // 起点由 Linnkit 决定：同批还有未执行的调用时先跑完，再回到模型。
                    await this.engine.resumeSession(checkpointKey, {
                      expectedRevision: execution.expectedCheckpointRevision,
                      expectedNodeId: 'wait_user',
                      localPatch: sessionLocal,
                      maxSteps: finalReq.maxSteps,
                    })
                  : await this.engine.startSession(checkpointKey, sessionLocal, startNode, {
                      maxSteps: finalReq.maxSteps,
                    });
              logger.info(`GraphExecutor 完成：${stepCount} 步，最终节点：${checkpoint.nodeId}`);
              executionStepCount = stepCount;
              runIterationsUsed = checkpoint.local?.executorLocal?.stepCount;
              settlementContextUsage = graph.readCheckpointContextUsage(checkpoint.local);
              const waitUserEvents = [...(checkpoint.local?.history ?? []), ...graphEvents].filter(
                (
                  event
                ): event is Extract<RoutedRuntimeEvent, { type: 'requires_user_interaction' }> =>
                  event.type === 'requires_user_interaction'
              );

              const result = finalizeSuccessfulRun({
                conversationId,
                checkpointNodeId: checkpoint.nodeId,
                stepCount,
                events: hostPorts.getGeneratedEvents(),
              });
              recordRootRunTranscript({
                inputEvents: runtimeNewEvents,
                generatedEvents: result.events,
                availableTools: finalReq.availableTools,
              });
              return {
                result,
                checkpointNodeId: checkpoint.nodeId,
                runIterationsUsed: recoveryInputs
                  ? checkpoint.local?.executorLocal?.stepCount
                  : undefined,
                waitUserEvent: waitUserEvents[waitUserEvents.length - 1],
              };
            } catch (error) {
              recordRootRunTranscript({
                inputEvents: runtimeNewEvents,
                generatedEvents: hostPorts.getGeneratedEvents(),
                availableTools: finalReq.availableTools,
              });
              throw error;
            }
          }
        );
      };

      const executionOutcome = await executeAgentRun();
      hostPorts.finishCheckpointWrites?.();
      executionStepCount = executionOutcome.result.stepCount ?? 0;

      // wait_user 只是同一 run 的暂停点；真实终态必须在宣布成功前可靠收口进程。
      if (executionOutcome.checkpointNodeId !== 'wait_user') {
        await endCommandAgentRun();
      }

      await executionSettlement.settleSuccessfulExecution({
        checkpointNodeId: executionOutcome.checkpointNodeId,
        stepCount: executionStepCount,
        runIterationsUsed: executionOutcome.runIterationsUsed,
        ...(executionOutcome.waitUserEvent
          ? { waitUserEvent: executionOutcome.waitUserEvent }
          : {}),
        ...(settlementContextUsage ? { contextUsage: settlementContextUsage } : {}),
      });

      return {
        ...executionOutcome.result,
        events: hostPorts.getGeneratedEvents(),
      };
    } catch (error) {
      hostPorts.finishCheckpointWrites?.();
      if (runRequest.recoveryInputs) {
        const record = await runHandle.meta();
        // 明确取消是终态；网络重试耗尽、暂停和持久化失败只是 attempt 结束。
        if (
          record.status !== 'cancelled' &&
          record.status !== 'completed' &&
          record.status !== 'failed'
        ) {
          try {
            await endCommandAgentRun();
          } catch (cleanupError) {
            logger.error('Paused run command owner reconciliation remains pending', {
              runId: runHandle.runId,
              cleanupError,
            });
            // 停止进程失败不等于安全暂停；保留未收口的 pause intent，禁止继续抢占。
            await runHandle.pause('command_cleanup_pending');
            return finalizeFailedRun({
              conversationId,
              events: hostPorts.getGeneratedEvents(),
              isAbortError: true,
            });
          }
          try {
            await hostPorts.drainPersistence();
          } catch (persistenceError) {
            logger.error('Paused execution retains last committed checkpoint', {
              runId: runHandle.runId,
              persistenceError,
            });
          }
          const saved = await this.engine.peekCheckpoint(runHandle.runId);
          await runHandle.markPaused({
            currentNode: saved?.nodeId,
            iterationsUsed: saved?.local?.executorLocal?.stepCount ?? record.iterationsUsed,
            reason: resolveExecutionPauseReason({
              signal,
              error,
              failureFact: publishedRuntimeFailureFact,
            }),
          });
          logger.warn('Run paused at durable execution boundary', {
            runId: runHandle.runId,
            nodeId: saved?.nodeId,
            error,
          });
          return finalizeFailedRun({
            conversationId,
            events: hostPorts.getGeneratedEvents(),
            isAbortError: true,
          });
        }
      }
      try {
        await endCommandAgentRun();
      } catch (cleanupError: unknown) {
        // 已有执行失败/取消时保留原主终因，清理失败作为第二条可观察事实。
        logger.error('Agent run 失败后的命令进程收口也失败', {
          conversationId,
          agentRunId: commandAgentRunId,
          cleanupError,
        });
      }
      const isAbortError = error instanceof Error && error.name === 'AbortError';
      const failureFact = isAbortError
        ? undefined
        : (publishedRuntimeFailureFact ??
          publishRunFailureFact({ conversationId, turnId, error }, scopedRuntimeEventSink));
      if (isAbortError) {
        logger.info(`Agent mode interrupted for conversation ${conversationId}`);
      } else {
        logger.error(`Agent mode failed for conversation ${conversationId}`, error);
      }

      try {
        const failedCheckpoint = await this.engine.peekCheckpoint(runHandle.runId);
        if (!settlementContextUsage) {
          settlementContextUsage = graph.readCheckpointContextUsage(failedCheckpoint?.local);
        }
        // Checkpointer 已执行正式 schema admission；累计预算不是当前 execution 的步数。
        runIterationsUsed = failedCheckpoint?.local?.executorLocal?.stepCount ?? runIterationsUsed;
      } catch (checkpointError: unknown) {
        // 可选快照读取失败不能阻止终态；未知累计量缺省，不把旧 Registry 当作本次完整预算。
        logger.error('Agent run 失败后无法接纳 checkpoint metrics', {
          conversationId,
          runId: runHandle.runId,
          checkpointError,
        });
      }

      if (isAbortError) {
        await executionSettlement.settleFailedExecution({
          kind: 'cancelled',
          stepCount: executionStepCount,
          runIterationsUsed,
          abortReason: signal.reason,
          ...(settlementContextUsage ? { contextUsage: settlementContextUsage } : {}),
        });
      } else if (failureFact) {
        await executionSettlement.settleFailedExecution({
          kind: 'failed',
          stepCount: executionStepCount,
          runIterationsUsed,
          failureFact,
          ...(settlementContextUsage ? { contextUsage: settlementContextUsage } : {}),
        });
      }

      return finalizeFailedRun({
        conversationId,
        events: hostPorts.getGeneratedEvents(),
        isAbortError,
      });
    } finally {
      signal.removeEventListener('abort', stopCommandsOnAbort);
      releaseCheckpointBinding?.();
      // 此处已经离开 Graph、工具执行和执行结算流程，之后不会再产生该 run 的 tool call。
      commandRunEndBarrier?.release();
    }
  }
}

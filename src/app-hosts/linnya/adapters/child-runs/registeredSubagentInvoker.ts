import type { ModelPurposeSnapshot } from '@app/schemas';
import { ChildRunLimitExceededError } from '../../application/run-resumption';
import type { PromptKey } from 'src/app-hosts/linnya/agent-registry/prompt.types';
import type { AgentDefinition } from 'src/app-hosts/linnya/agent-registry/types';
import { generateSubrunId, runIdFromSubrunId, type RunId } from '@linnlabs/linnkit/contracts';
import { childRuns, graph, tools } from '@linnlabs/linnkit/runtime-kernel';
import { recordRunTranscript, runWithLlmAuditContext } from 'src/domains/audit';
import { runWithInferenceSession } from '../inference';
import { createLinnyaChildRunInvoker } from './childRunInvokerFactory';
import {
  LinnyaRegisteredChildRunLifecycle,
  type RegisteredChildRunLifecyclePort,
} from './childRunLifecycle';
import type { RegisteredAgentResolverPort } from './registeredAgentResolver';
import { createDefaultRegisteredAgentResolver } from './registeredAgentResolver';
import type { LinnyaAgentRuntimeScope } from 'src/app-hosts/linnya/adapters/runtime-assembly/agentRuntimeScope';
import type { telemetry } from '@linnlabs/linnkit/runtime-kernel';
import { CommandAgentRunIdSchema, CommandConversationIdSchema } from '@app/schemas/commands';
import type {
  CommandAgentRunEndBarrier,
  CommandAgentRunLifecyclePort,
} from 'src/app-hosts/linnya/adapters/commands/process-owner';
import { getLogger } from 'src/shared/logger';

const logger = getLogger('RegisteredChildRunInvoker');
import {
  ChildRequestAdmissionRejectedError,
  prepareDurableChildInvocation,
  stableChildSubrunId,
  type DurableChildRuntime,
} from './durableChildInvocation';
import { decideUnsettledToolRetry } from '../../application/run-resumption/functions/decideUnsettledToolRetry';
import { createRunToolRecoveryPort } from '../../application/run-resumption/functions/createRunToolRecoveryPort';
import { derivePluginAwareToolContext } from '../../plugin-registry/toolContextDerivation';
import {
  applyCommandRunPermissionCap,
  type CommandRunPermissionContext,
} from 'src/domains/commands/features/permission-settings';

type RegisteredChildRunParentContext = childRuns.ChildRunInvokeConfig['parentToolContext'] & {
  readonly modelPurposeSnapshot?: ModelPurposeSnapshot;
  readonly commandRunPermission?: CommandRunPermissionContext;
};

export interface RegisteredChildRunRequest
  extends childRuns.ChildRunRequest<RegisteredChildRunParentContext> {
  promptKey: PromptKey;
  delegation?: { type: string; description: string; prompt: string };
  allowedSubagentTypes?: readonly string[];
  inheritEnvironment?: boolean;
}

export interface RegisteredChildRunResult extends childRuns.ChildRunResult {
  promptKey: PromptKey;
}

export type RegisteredChildRunInvokerPort = childRuns.ChildRunInvokerPort<
  RegisteredChildRunRequest,
  RegisteredChildRunResult
>;

function resolveAbortSignal(params: RegisteredChildRunRequest): AbortSignal | undefined {
  return params.executionPolicy?.abortSignal ?? params.parentToolContext.abortSignal;
}

function resolveMaxSteps(
  params: RegisteredChildRunRequest,
  agentDefinition: AgentDefinition
): number | undefined {
  return params.executionPolicy?.maxSteps ?? agentDefinition.config?.maxSteps;
}

function resolveModelId(
  params: RegisteredChildRunRequest,
  agentDefinition: AgentDefinition
): string | undefined {
  const explicitModelId = params.executionPolicy?.modelId;
  if (typeof explicitModelId === 'string' && explicitModelId.trim().length > 0) {
    return explicitModelId.trim();
  }

  if (agentDefinition.config?.modelPolicy?.kind !== 'inherit_parent') {
    return undefined;
  }

  const parentModelId = params.parentToolContext.modelId;
  if (typeof parentModelId === 'string' && parentModelId.trim().length > 0) {
    return parentModelId.trim();
  }

  throw new Error(
    `[RegisteredChildRunInvoker] agent ${agentDefinition.id} requires parentToolContext.modelId to inherit the parent model`
  );
}

function createSubrunTracePublisher(params: RegisteredChildRunRequest) {
  const { parentToolContext, tracePolicy } = params;
  const parentToolCallId = tracePolicy?.parentToolCallId ?? parentToolContext.parentToolCallId;
  if (!parentToolCallId || typeof parentToolContext.createSubRunTracePublisher !== 'function') {
    return undefined;
  }

  const subrunId = tracePolicy?.subrunId ?? generateSubrunId();
  return {
    subrunId,
    publisher: parentToolContext.createSubRunTracePublisher({
      parentToolCallId,
      subrunId,
      source: tracePolicy?.source,
      metadata: tracePolicy?.metadata,
    }),
  };
}

function resolveChildRunId(params: RegisteredChildRunRequest, subrunId: string): RunId {
  const explicitRunId = params.executionPolicy?.runId;
  if (explicitRunId !== undefined) {
    return explicitRunId;
  }
  return runIdFromSubrunId(subrunId);
}

function resolveParentRunId(params: RegisteredChildRunRequest): RunId | undefined {
  const explicitParentRunId = params.executionPolicy?.parentRunId;
  if (explicitParentRunId !== undefined) {
    return explicitParentRunId;
  }
  return params.parentToolContext.runId;
}

function resolveConversationId(params: RegisteredChildRunRequest): string | undefined {
  const explicitConversationId = params.executionPolicy?.conversationId;
  if (typeof explicitConversationId === 'string' && explicitConversationId.trim().length > 0) {
    return explicitConversationId.trim();
  }
  const contextConversationId = params.parentToolContext.conversationId;
  return typeof contextConversationId === 'string' && contextConversationId.trim().length > 0
    ? contextConversationId.trim()
    : undefined;
}

function requireConversationIdForLifecycle(
  conversationId: string | undefined,
  childRunId: string
): string {
  if (conversationId) {
    return conversationId;
  }
  throw new Error(
    `[RegisteredChildRunInvoker] parentToolContext.conversationId is required before starting child run ${childRunId}`
  );
}

function requireParentRunIdForLifecycle(parentRunId: RunId | undefined, childRunId: RunId): RunId {
  if (parentRunId) {
    return parentRunId;
  }
  throw new Error(
    `[RegisteredChildRunInvoker] parentToolContext.runId or executionPolicy.parentRunId is required before starting child run ${childRunId}`
  );
}

function toRegisteredChildRunResult(params: {
  promptKey: PromptKey;
  subrunId: string;
  result: childRuns.ChildRunInvokeResult;
}): RegisteredChildRunResult {
  const { promptKey, subrunId, result } = params;
  return {
    promptKey,
    ...(typeof result.runId === 'string' ? { runId: result.runId } : {}),
    ...(typeof result.parentRunId === 'string' ? { parentRunId: result.parentRunId } : {}),
    subrunId,
    success: result.success,
    ...(result.cancelled ? { cancelled: true } : {}),
    finalAnswer: typeof result.finalAnswer === 'string' ? result.finalAnswer : '',
    ...(typeof result.lastProgress === 'string' ? { lastProgress: result.lastProgress } : {}),
    events: result.events,
    stepCount: result.stepCount,
    ...(typeof result.error === 'string' && result.error.trim().length > 0
      ? { error: result.error }
      : {}),
    ...(typeof result.judgeToolOutput === 'string'
      ? { judgeToolOutput: result.judgeToolOutput }
      : {}),
  };
}

export class RegisteredChildRunInvoker implements RegisteredChildRunInvokerPort {
  private readonly agentResolver: RegisteredAgentResolverPort;
  private readonly childRunInvoker: Pick<childRuns.ChildRunInvoker, 'invoke'>;
  private readonly lifecycle: RegisteredChildRunLifecyclePort;
  private readonly commandAgentRunLifecycle?: CommandAgentRunLifecyclePort;
  private readonly recovery?: DurableChildRuntime;

  constructor(dependencies: {
    agentResolver: RegisteredAgentResolverPort;
    childRunInvoker: Pick<childRuns.ChildRunInvoker, 'invoke'>;
    lifecycle: RegisteredChildRunLifecyclePort;
    commandAgentRunLifecycle?: CommandAgentRunLifecyclePort;
    recovery?: DurableChildRuntime;
  }) {
    this.agentResolver = dependencies.agentResolver;
    this.childRunInvoker = dependencies.childRunInvoker;
    this.lifecycle = dependencies.lifecycle;
    this.commandAgentRunLifecycle = dependencies.commandAgentRunLifecycle;
    this.recovery = dependencies.recovery;
  }

  async invoke(params: RegisteredChildRunRequest): Promise<RegisteredChildRunResult> {
    const parentId = resolveParentRunId(params);
    const parentDescriptor = parentId
      ? await this.recovery?.runDescriptors?.load(parentId)
      : undefined;
    if (parentDescriptor && !params.tracePolicy?.subrunId) {
      const callId =
        params.tracePolicy?.parentToolCallId ?? params.parentToolContext.parentToolCallId;
      if (!callId)
        throw new graph.RunRecoveryBlockedError('Durable child requires a parent tool call');
      params = {
        ...params,
        tracePolicy: {
          ...params.tracePolicy,
          subrunId: stableChildSubrunId(parentDescriptor.runId, callId),
        },
      };
    }
    const abortSignal = resolveAbortSignal(params);

    const { agentDefinition, agentConfig } = this.agentResolver.resolveByPromptKey(
      params.promptKey
    );
    const seedHistoryEvents = childRuns.pickChildRunSeedHistory({
      parentHistory: tools.readToolContextWorkingHistory(params.parentToolContext),
      historyPolicy: params.historyPolicy,
    });

    const traceBinding = createSubrunTracePublisher(params);
    const subrunId = traceBinding?.subrunId ?? params.tracePolicy?.subrunId ?? generateSubrunId();
    const childRunId = resolveChildRunId(params, subrunId);
    const parentRunId = resolveParentRunId(params);
    const parentToolCallId =
      params.tracePolicy?.parentToolCallId ?? params.parentToolContext.parentToolCallId;
    const modelId = resolveModelId(params, agentDefinition);
    const maxSteps = resolveMaxSteps(params, agentDefinition);
    const conversationId = resolveConversationId(params);
    const durable =
      parentDescriptor && this.recovery && parentToolCallId
        ? await prepareDurableChildInvocation({
            runtime: this.recovery,
            params,
            parent: parentDescriptor,
            agentDefinition,
            agentConfig,
            runId: childRunId,
            subrunId,
            parentToolCallId,
            modelId,
            maxSteps,
            seedHistory: seedHistoryEvents,
          }).catch(error => {
            // 首次业务拒绝尚未创建 child，父 Agent 可以修改请求；不能伪装成 checkpoint 损坏。
            if (error instanceof ChildRequestAdmissionRejectedError) throw error;
            // 恢复输入/能力校验失败不是 child 已执行失败，不能让父工具提交失败终态后绕过它。
            throw new graph.RunRecoveryBlockedError(
              `Child recovery admission failed: ${error instanceof Error ? error.message : String(error)}`
            );
          })
        : undefined;
    if (agentDefinition.config?.maxCallsPerParentRun !== undefined && !durable) {
      throw new Error('Bounded child run requires durable admission');
    }
    if (agentDefinition.requestAdmission && !durable) {
      throw new Error('Child request admission requires durable parent inputs');
    }
    // 恢复沿用原 request；嵌套 child 必须覆盖父名单，不能把作者的能力当作网页 worker 的能力。
    const allowedTools = durable
      ? durable.descriptor.request.availableTools
      : agentConfig.availableTools;
    // 非持久调用也接受已提供 conversationView 的上下文；派生前由 framework 接纳其运行能力。
    tools.ensureToolContextRuntimeCapability({ context: params.parentToolContext });
    const inheritedCommandPermission = params.parentToolContext.commandRunPermission;
    const childCommandPermission = durable
      ? durable.descriptor.commandPermission
      : inheritedCommandPermission === undefined
        ? undefined
        : applyCommandRunPermissionCap(
            inheritedCommandPermission,
            agentDefinition.config?.commandPermissionCap
          );
    const childParentToolContext = derivePluginAwareToolContext(params.parentToolContext, {
      // 持久 child 已把父级与自身上限中较低者冻结在 descriptor；恢复和首次执行都用同一份。
      commandRunPermission: childCommandPermission,
      // 每个 child 使用自己的冻结身份；父级任务准备能力不能被子级或嵌套 worker 借用。
      callerAgentId: durable ? durable.descriptor.request.callerAgentId : agentDefinition.id,
      // 持久 child 恢复使用自身原选择，不能继承调用者后来修改的设置。
      modelPurposeSnapshot: durable
        ? durable.descriptor.request.modelPurposeSnapshot
        : params.parentToolContext.modelPurposeSnapshot,
      allowedSubagentTypes: durable?.descriptor.request.allowedSubagentTypes,
      // 帮忙候选同样只认子运行自己的冻结请求；不能沿用父级的名单。
      callableAgents: durable?.descriptor.request.callableAgents,
      // 点名和原话是说给父运行的，不传给下一层。
      mentionedAgents: undefined,
      userQuote: undefined,
      rawUserContent: undefined,
      // Skill 名单按子 Agent 自己的定义或冻结请求计算，不沿用父级。
      allowedSkills: durable
        ? durable.descriptor.request.allowedSkills
        : agentDefinition.config?.skill?.allowedSkills,
      // 后续委派继续使用本 child 原来接纳的环境；恢复不能借用调用方的新视图。
      childRunContextInjections: durable
        ? durable.descriptor.request.fences
        : params.inheritEnvironment === false ? [] : params.parentToolContext.childRunContextInjections,
      registeredRootAllowedTools: undefined,
      authorizedHostToolCall: undefined,
      registeredChildAllowedTools:
        allowedTools === undefined ? undefined : Object.freeze([...allowedTools]),
    });
    if (durable?.record?.status === 'completed') {
      const result = await this.childRunInvoker.invoke({
        agentConfig,
        userMessage: durable.descriptor.request.query,
        parentToolContext: childParentToolContext,
        conversationId,
        runId: childRunId,
        parentRunId,
        abortSignal,
        runtimeEventSink: () => {
          throw new Error('Completed child must not publish new facts');
        },
        persistence: {
          checkpointer: durable.checkpointer,
          expectedRevision: durable.checkpoint?.revision,
          executionCheckpointPort: {
            commit: async () => {
              throw new Error('Completed child must not execute');
            },
          },
        },
      });
      return toRegisteredChildRunResult({ promptKey: params.promptKey, subrunId, result });
    }
    const lifecycleRun = await this.lifecycle
      .start({
        runId: childRunId,
        parentRunId: requireParentRunIdForLifecycle(parentRunId, childRunId),
        conversationId: requireConversationIdForLifecycle(conversationId, childRunId),
        agentDefinition,
        request: {
          promptKey: params.promptKey,
          userMessage: params.userMessage,
          modelId,
          maxSteps,
          availableTools: agentConfig.availableTools,
        },
        abortSignal,
        metadata: {
          subrunId,
          traceSource: params.tracePolicy?.source,
          traceMetadata: params.tracePolicy?.metadata,
        },
        parentTracePublisher: traceBinding?.publisher,
        descriptor: durable?.descriptor,
        resumeFrom: durable?.record,
      })
      .catch(error => {
        if (error instanceof ChildRunLimitExceededError) throw error;
        if (durable)
          throw new graph.RunRecoveryBlockedError(
            `Child lifecycle admission failed: ${error instanceof Error ? error.message : String(error)}`
          );
        throw error;
      });
    let result: childRuns.ChildRunInvokeResult;
    let commandRunEndBarrier: CommandAgentRunEndBarrier | undefined;
    const lifecycle = this.lifecycle;
    const childAbortSignal = lifecycleRun.handle.signal;
    let commandCleanup: Promise<void> | undefined;
    const endCommandAgentRun = (): Promise<void> => {
      if (!this.commandAgentRunLifecycle) return Promise.resolve();
      commandCleanup ??= this.commandAgentRunLifecycle.endAgentRun({
        conversationId: CommandConversationIdSchema.parse(
          requireConversationIdForLifecycle(conversationId, childRunId)
        ),
        agentRunId: CommandAgentRunIdSchema.parse(childRunId),
      }).then(barrier => { commandRunEndBarrier = barrier; });
      return commandCleanup;
    };

    const recordSecondaryCleanupFailure = (cleanupError: unknown): void => {
      logger.error('Child Agent run 失败后的命令进程收口也失败', {
        conversationId,
        childRunId,
        cleanupError,
      });
    };
    // 子运行也必须在 abort 当下停止自己的 Shell，不能等待在途工具自然结束。
    const stopCommandsOnAbort = (): void => {
      void endCommandAgentRun().catch(recordSecondaryCleanupFailure);
    };
    childAbortSignal.addEventListener('abort', stopCommandsOnAbort, { once: true });
    if (childAbortSignal.aborted) stopCommandsOnAbort();

    try {
      try {
        await lifecycle.markRunning(lifecycleRun);

        // child 可以显式选择另一 Conversation；不能借用父作用域或仅在审计开启时绑定身份。
        result = await runWithInferenceSession(conversationId, () => runWithLlmAuditContext(
          {
            ...(conversationId ? { conversationId } : {}),
            runId: childRunId,
            parentRunId,
            traceId: childRunId,
            subrunId,
            ...(parentToolCallId ? { parentToolCallId } : {}),
            source: params.tracePolicy?.source ?? 'child_run',
          },
          async () => {
            const childResult = await this.childRunInvoker.invoke({
              agentConfig,
              userMessage: params.userMessage,
              parentToolContext: durable
                ? derivePluginAwareToolContext(childParentToolContext, {
                    toolResultReceipts: this.recovery?.toolResults?.forExecution(
                      childRunId,
                      lifecycleRun.eventBus.executionId
                    ),
                  })
                : childParentToolContext,
              conversationId,
              runId: childRunId,
              parentRunId,
              seedHistoryEvents,
              runtimeEventSink: lifecycleRun.runtimeEventSink,
              runtimeEventCommitPort: lifecycleRun.runtimeEventCommitPort,
              maxSteps,
              modelId,
              abortSignal: childAbortSignal,
              ...(durable
                ? {
                    initialInput: {
                      turnId: durable.descriptor.turnId,
                      request: durable.descriptor.request,
                    },
                    seedHistoryEvents: durable.seedHistory ?? seedHistoryEvents,
                    persistence: {
                      checkpointer: durable.checkpointer,
                      expectedRevision: durable.checkpoint?.revision,
                      toolRecoveryPort: createRunToolRecoveryPort(
                        this.recovery?.toolResults && {
                          read: (callId, toolName) =>
                            this.recovery?.toolResults?.read(childRunId, callId, toolName),
                        },
                        decideUnsettledToolRetry
                      ),
                      executionCheckpointPort: {
                        commit: (key: string, state: graph.EngineState) =>
                          lifecycleRun.persistence.commitCheckpoint(key, state),
                      },
                    },
                  }
                : {}),
            });
            if (Array.isArray(childResult.transcriptMessages)) {
              recordRunTranscript({
                transcriptMessages: childResult.transcriptMessages,
                toolset: childResult.toolset,
              });
            }
            return childResult;
          }
        ));
      } catch (error) {
        // 用户取消父 run 时，Supervisor 先 abort 再落 cancelled 状态，转发到 child 的信号会比
        // child 自己的终态更早到达；此时读状态还不是 cancelled。非暂停原因的 abort 就是取消，
        // 不能当成“执行中断待续跑”，否则父工具调用没有配对结果、run 以错误结束。
        const stoppedByCancel = childAbortSignal.aborted && !graph.isRunPauseSignal(childAbortSignal);
        if (
          durable &&
          !stoppedByCancel &&
          (await lifecycleRun.handle.meta()).status !== 'cancelled'
        ) {
          logger.warn('Durable child attempt interrupted', { childRunId, error });
          // 未知 child 结果不能作为父工具失败终态；保留原子图，父图等待同一次调用恢复。
          lifecycleRun.persistence.finishCheckpointWrites();
          try {
            await endCommandAgentRun();
          } catch (cleanupError) {
            recordSecondaryCleanupFailure(cleanupError);
            await lifecycleRun.handle.pause('command_cleanup_pending');
            throw new graph.RunRecoveryBlockedError('Child command cleanup is pending');
          }
          const checkpoint = await durable.checkpointer.load(childRunId);
          await lifecycleRun.handle.markPaused({
            reason: 'child_execution_interrupted',
            currentNode: checkpoint?.nodeId,
            iterationsUsed: checkpoint?.local?.executorLocal?.stepCount,
          });
          throw new graph.RunRecoveryBlockedError(
            'Child execution interrupted; continue the original child'
          );
        }
        try {
          await endCommandAgentRun();
        } catch (cleanupError: unknown) {
          recordSecondaryCleanupFailure(cleanupError);
        }
        if (error instanceof Error && error.name === 'AbortError') {
          await lifecycle.markCancelled(lifecycleRun, error);
        } else {
          await lifecycle.markFailed(lifecycleRun, error);
        }
        throw error;
      }

      lifecycleRun.persistence.finishCheckpointWrites();
      // invoke 返回本 attempt 的步数；持久生命周期必须保留整个 child 的累计预算，完成、失败、取消三种终态都写这个值。
      const iterationsUsed = durable
        ? ((await durable.checkpointer.load(childRunId))?.local?.executorLocal?.stepCount ??
          result.stepCount)
        : result.stepCount;
      if (result.success) {
        try {
          await endCommandAgentRun();
        } catch (cleanupError: unknown) {
          if (durable) {
            await lifecycleRun.handle.pause('command_cleanup_pending');
            throw new graph.RunRecoveryBlockedError(
              'Child result is committed but command cleanup is pending'
            );
          }
          await lifecycle.markFailed(lifecycleRun, cleanupError, iterationsUsed);
          throw cleanupError;
        }
      } else {
        try {
          await endCommandAgentRun();
        } catch (cleanupError: unknown) {
          recordSecondaryCleanupFailure(cleanupError);
        }
      }

      // Linnkit 将同步 child-run 的取消归一化为 Result；这里必须先于 success/failed 分流。
      if (result.cancelled) {
        await lifecycle.markCancelled(
          lifecycleRun,
          result.error ?? 'child-run cancelled',
          iterationsUsed
        );
      } else if (result.success) {
        await lifecycle.markCompleted(lifecycleRun, iterationsUsed);
      } else {
        await lifecycle.markFailed(
          lifecycleRun,
          result.error ?? 'child-run failed',
          iterationsUsed
        );
      }
    } finally {
      childAbortSignal.removeEventListener('abort', stopCommandsOnAbort);
      lifecycle.close(lifecycleRun);
      // child lifecycle 已关闭，之后只剩结果投影，不再允许产生该 run 的 tool call。
      commandRunEndBarrier?.release();
    }

    return toRegisteredChildRunResult({
      promptKey: params.promptKey,
      subrunId,
      result,
    });
  }
}

export function createRegisteredChildRunInvoker(dependencies: {
  runtime: Pick<
    LinnyaAgentRuntimeScope,
    | 'supervisor'
    | 'eventStore'
    | 'nextEventStoreId'
    | 'costCollector'
    | 'auditPort'
    | 'llmInputMaterializer'
    | 'toolModelInputResolver'
    | 'runDescriptors'
    | 'recoveryCheckpointer'
    | 'runAdmissionCommit'
    | 'createCheckpointWriter'
    | 'toolResults'
  > & { readonly audit: Pick<LinnyaAgentRuntimeScope['audit'], 'level' | 'levelForRun'> };
  telemetryPort: telemetry.TelemetryPort;
  agentResolver?: RegisteredAgentResolverPort;
  childRunInvoker?: Pick<childRuns.ChildRunInvoker, 'invoke'>;
  releaseReferenceReads?: (conversationId: string, runId: string) => void;
  commandRuntime:
    | { readonly kind: 'disabled' }
    | {
        readonly kind: 'enabled';
        readonly agentRunLifecycle: CommandAgentRunLifecyclePort;
      };
}): RegisteredChildRunInvokerPort {
  return new RegisteredChildRunInvoker({
    agentResolver: dependencies.agentResolver ?? createDefaultRegisteredAgentResolver(),
    childRunInvoker:
      dependencies.childRunInvoker ??
      createLinnyaChildRunInvoker({
        telemetryPort: dependencies.telemetryPort,
        auditPort: dependencies.runtime.auditPort,
        llmInputMaterializer: dependencies.runtime.llmInputMaterializer,
        modelInputResolver: dependencies.runtime.toolModelInputResolver,
      }),
    lifecycle: new LinnyaRegisteredChildRunLifecycle({
      audit: dependencies.runtime.audit,
      supervisor: dependencies.runtime.supervisor,
      eventStore: dependencies.runtime.eventStore,
      nextEventStoreId: dependencies.runtime.nextEventStoreId,
      costCollector: dependencies.runtime.costCollector,
      runAdmissionCommit: dependencies.runtime.runAdmissionCommit,
      createCheckpointWriter: dependencies.runtime.createCheckpointWriter,
      releaseReferenceReads: dependencies.releaseReferenceReads,
    }),
    commandAgentRunLifecycle:
      dependencies.commandRuntime.kind === 'enabled'
        ? dependencies.commandRuntime.agentRunLifecycle
        : undefined,
    recovery: dependencies.runtime,
  });
}

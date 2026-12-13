import type { ConversationNextRequest } from '@app/schemas';
import { runIdFromTurnId, type RunId } from '@linnlabs/linnkit/contracts';
import type { runSupervisor } from '@linnlabs/linnkit/runtime-kernel';
import type { Logger } from 'src/shared/logger';
import type { AgentInvokeRequest } from 'src/app-hosts/linnya/context/agent/contracts';
import { resolveRunnableDefinitionForAgentSpec, runnableDefinitionToAgentSpec } from '../../runtime/agentDefinitionToAgentSpec';
import type { RunDescriptor } from '../../../application/run-resumption';
import type { ClaimRevocationNoticeStore } from '../../persistence/claim-revocation-notices';
import { resolveTurnId } from '../agent-runner/runBootstrapper';
import type { FlowCommand } from '../definitions/flowCommand';
import { FlowHostSessionService } from '../flow.host-session.service';
import { assignIncomingEventIds } from '../flow.incoming-event-identities';
import type { EventPersistenceCoordinator } from '../flow.persistence';
import { admitDurableFlowStart } from '../flow.run-admission';
import type { FlowRunPreparationService } from '../flow.run-preparation.service';
import type { FlowAgentRunnerPort } from '../flow.runner-handoff';
import type { FlowRuntimePort } from '../flow.runtime';
import type { FlowExecutionResult, FlowRunAcceptance, SSESink } from '../flow.schemas';
import { externalSenderRunMetadata } from '../functions/externalSenderRunMetadata';
import type { RoutedFlowIncomingEventBatch } from '../incoming-events/definitions/flowIncomingEventBatch';
import type { FlowIncomingEventPreparer } from '../incoming-events/orchestration/prepareFlowIncomingEventBatch';
import type { FlowExecutionCompletionRegistry } from '../interactive-run/orchestration/flowExecutionCompletionRegistry';

interface FlowExecutionLifecycleObserver {
  readonly onAccepted: (acceptance: FlowRunAcceptance) => void;
}

class FlowLifecycleSettlementError extends Error {
  constructor(
    readonly flowError: unknown,
    readonly lifecycleError: unknown
  ) {
    super('Flow failed and its Host lifecycle settlement also failed');
    this.name = 'FlowLifecycleSettlementError';
  }
}

export function createFlowRunExecutor({
  agentRunner,
  persistenceCoordinator,
  incomingEventPreparer,
  runPreparationService,
  runtime,
  executionCompletions,
  claimRevocationNotices,
  logger,
}: {
  readonly agentRunner: FlowAgentRunnerPort;
  readonly persistenceCoordinator: EventPersistenceCoordinator;
  readonly incomingEventPreparer: FlowIncomingEventPreparer;
  readonly runPreparationService: FlowRunPreparationService;
  readonly runtime: FlowRuntimePort;
  readonly executionCompletions: FlowExecutionCompletionRegistry;
  readonly claimRevocationNotices?: Pick<ClaimRevocationNoticeStore, 'pending'>;
  readonly logger: Pick<Logger, 'info' | 'error'>;
}) {
  return async function execute(
    req: ConversationNextRequest,
    sseSink: SSESink,
    signal: AbortSignal | undefined,
    options: { persist?: boolean } | undefined,
    command: FlowCommand,
    lifecycleObserver?: FlowExecutionLifecycleObserver
  ): Promise<FlowExecutionResult> {
    const request = assignIncomingEventIds(req);
    const shouldPersist = options?.persist !== false; // 默认为 true
    let didThrow = false;
    const conversationId = request.conversation_id || `conv_${Date.now()}`;
    const turnId = resolveTurnId(request.options, request.new_events);
    logger.info(`Starting conversation flow for ${conversationId}`);

    const hostSession = new FlowHostSessionService({
      conversationId,
      sseSink,
      shouldPersist,
      persistenceCoordinator,
      eventStore: runtime.eventStore,
      nextEventStoreId: runtime.nextEventStoreId,
      createCheckpointWriter: runtime.createCheckpointWriter,
    });

    let result: FlowExecutionResult | undefined;
    let turnIdForTransportEnd: string | undefined;
    let runIdForTransportEnd: RunId | undefined;
    let transportEndReason: 'complete' | 'error' | 'interrupted' = 'complete';
    let runHandle: runSupervisor.RunHandle<AgentInvokeRequest> | undefined;
    let executionCompletion: ReturnType<FlowExecutionCompletionRegistry['register']> | undefined;
    let resumeClaim: runSupervisor.RunResumeClaim<AgentInvokeRequest> | undefined;
    let runAccepted = false;
    let runnerDispatched = false;
    let recoveryInputs: RunDescriptor | undefined;
    let incomingCommitted = false;
    let replacedPausedRunId: RunId | undefined;
    let flowError: unknown;

    try {
      const preparation = await runPreparationService.prepareForRun(
        request,
        conversationId,
        turnId,
        shouldPersist,
        command.kind
      );

      if (preparation.kind === 'persist_only') {
        turnIdForTransportEnd = turnId;
        const hostOnlyRunId = runIdFromTurnId(turnId);
        result = await hostSession.withConversationAdmissionForIncoming(
          request,
          preparation.incomingBatch.events,
          async () => {
            hostSession.bindRunIdentity({
              runId: hostOnlyRunId,
              lane: 'foreground',
              visibility: 'conversation',
            });
            const incomingBatch = hostSession.routeIncomingEventBatch(preparation.incomingBatch);
            await hostSession.createExplicitRootRunSession(hostOnlyRunId, {
              kind: 'user_input',
              toolset_version: 'linnya-host-only',
            });
            try {
              await incomingEventPreparer.persistAndRelease(incomingBatch, () =>
                hostSession.persistIncomingEvents(request, incomingBatch)
              );
              hostSession.emitCommittedUserInputs(request, incomingBatch);
              await hostSession.completeRootRunSession();
              return preparation.result;
            } catch (error) {
              await hostSession.failRootRunSession('HOST_ONLY_RUN_FAILED', error);
              throw error;
            }
          }
        );
      } else {
        const registrationPrepared = preparation.prepared;
        const { agentInvokeReq: registrationRequest, incomingBatch: preparedIncomingBatch } =
          registrationPrepared;
        logger.info('Routing to agent mode via unified AgentRunner');
        turnIdForTransportEnd = turnId;
        const definition = resolveRunnableDefinitionForAgentSpec(registrationRequest.promptKey);
        if (!definition) {
          throw new Error(
            `[FlowOrchestrator] 未找到 promptKey="${registrationRequest.promptKey}" 的 AgentDefinition`
          );
        }
        const runLane = request.options?.run_lane ?? 'foreground';
        const eventVisibility =
          request.options?.event_visibility ?? (runLane === 'auxiliary' ? 'none' : 'conversation');
        const admittedRun = await hostSession.withConversationAdmissionForIncoming(
          request,
          preparedIncomingBatch.events,
          async () => {
            let committedIncoming: RoutedFlowIncomingEventBatch | undefined;
            // run/claim 必须在 lifecycle gate 释放前成为可观察 owner；否则删除可能在
            // admission 和 owner 注册之间插入，漏掉刚启动的工作。
            if (command.kind === 'resume') {
              executionCompletion = executionCompletions.register(
                command.runId,
                conversationId
              );
            }
            const resolvedRunHandle =
              command.kind === 'resume'
                ? await (async () => {
                    resumeClaim = await runtime.supervisor.claimResume(
                      command.runId,
                      command.interaction,
                      hostSession.eventBus,
                      signal
                    );
                    return resumeClaim.handle;
                  })()
                : await (async () => {
                    if (shouldPersist && runtime.runDescriptors) {
                      const admitted = await admitDurableFlowStart({
                        runtime,
                        runner: agentRunner,
                        host: hostSession,
                        prepared: registrationPrepared,
                        request,
                        conversationId,
                        turnId,
                        agentSpec: runnableDefinitionToAgentSpec(definition),
                        lane: runLane,
                        visibility: eventVisibility,
                        claimRevocationNotices,
                        signal,
                      });
                      recoveryInputs = admitted.descriptor;
                      committedIncoming = admitted.incoming;
                      replacedPausedRunId = admitted.replacedRunId;
                      incomingCommitted = true;
                      runAccepted = true;
                      return admitted.handle;
                    }
                    const registeredHandle = await runtime.supervisor.registerRun({
                      concurrencyKey:
                        runLane === 'foreground'
                          ? `conversation:${conversationId}:foreground`
                          : undefined,
                      parentSignal: signal,
                      conversationId,
                      agentSpec: runnableDefinitionToAgentSpec(definition),
                      request: registrationRequest,
                      eventBus: hostSession.eventBus,
                      eventStore: runtime.eventStore,
                      costCollector: runtime.costCollector,
                      metadata: {
                        // 非持久恢复入口也在注册时冻结，不能在 producer 发事件时读默认值。
                        auditLevel: runtime.audit.level,
                        executionId: hostSession.sequencer.getExecutionId(),
                        turnId,
                        traceId: registrationRequest.review_run_id ?? turnId,
                        originalSource: 'flow',
                        lane: runLane,
                        visibility: eventVisibility,
                        ...externalSenderRunMetadata(request),
                      },
                    });
                    runAccepted = true;
                    return registeredHandle;
                  })();
            runHandle = resolvedRunHandle;
            if (command.kind === 'start') {
              executionCompletion = executionCompletions.register(
                resolvedRunHandle.runId,
                conversationId
              );
            }
            runIdForTransportEnd = resolvedRunHandle.runId;
            hostSession.bindRunIdentity({
              runId: resolvedRunHandle.runId,
              lane: runLane,
              visibility: eventVisibility,
            });
            const incomingBatch = committedIncoming ?? hostSession.routeIncomingEventBatch(preparedIncomingBatch);
            const hostPorts = hostSession.createRunnerHostPorts();
            await hostSession.openRootRunSession(resolvedRunHandle.runId);
            return { resolvedRunHandle, incomingBatch, hostPorts };
          }
        );
        const { resolvedRunHandle, hostPorts } = admittedRun;
        let { incomingBatch } = admittedRun;
        if (shouldPersist && runtime.runDescriptors) {
          if (command.kind === 'resume') {
            recoveryInputs =
              (await runtime.runDescriptors.load(resolvedRunHandle.runId)) ?? undefined;
            if (!recoveryInputs)
              throw new Error('Original interaction run descriptor is unavailable');
          }
        }

        /**
         * 中文备注：
         * - destination run 必须先注册，原子 replace 才能明确保护这条新 run；
         * - run 行必须先由 linnkit RunSupervisor 注册，保证 SQLite `runs.id`
         *   与 runtime root runId 是同一个事实。
         */
        if (command.kind === 'resume' && resumeClaim && recoveryInputs) {
          const admission = runtime.runAdmissionCommit;
          if (!admission) throw new Error('Durable interaction admission is unavailable');
          const notices = recoveryInputs.options?.run_lane !== 'auxiliary' && recoveryInputs.options?.event_visibility !== 'none'
            ? claimRevocationNotices?.pending(conversationId, resolvedRunHandle.runId)
            : undefined;
          // 最后一个工具等待响应时，恢复会直接走模型，Linnkit 不再进入 ToolNode。
          // 响应本身就是这批的最后一个结果，通知和响应一并提交才能保留同一送达语义。
          if (notices?.length && await agentRunner.willResumeInteractionToModel?.(
            resolvedRunHandle.runId, command.interaction.checkpointRevision,
          )) {
            incomingBatch = hostSession.appendClaimRevocationNotices(incomingBatch, turnId, notices);
          }
          await resumeClaim.activate({
            executionId: hostSession.sequencer.getExecutionId(),
            inputEventIds: incomingBatch.events.map(event => event.id),
            admissionCommit: (previous, next) =>
              admission.resume({ previous, next, incoming: incomingBatch }),
          });
          runAccepted = true;
          incomingCommitted = true;
        }
        if (!incomingCommitted) await hostSession.persistIncomingEvents(request, incomingBatch);
        if (resumeClaim && !runAccepted) {
          await resumeClaim.activate({ executionId: hostSession.sequencer.getExecutionId() });
          runAccepted = true;
        }
        hostSession.emitCommittedUserInputs(request, incomingBatch);
        hostSession.publishCommittedIncomingEvents(incomingBatch);
        // 回执之后的 draft/旧断点维护不撤销已提交的用户输入；恢复数据仍以新 run 为 owner。
        try {
          await incomingEventPreparer.releaseCommittedDrafts(incomingBatch);
          if (replacedPausedRunId) {
            await agentRunner.discardCheckpoint(replacedPausedRunId, conversationId);
            runtime.costCollector.release(replacedPausedRunId);
          }
        } catch (cleanupError) {
          logger.error('Committed admission resource cleanup deferred', cleanupError);
        }

        lifecycleObserver?.onAccepted({
          conversationId,
          incomingEventIds: incomingBatch.events.map(event => event.id),
          turnId,
          runId: resolvedRunHandle.runId,
          executionId: hostSession.sequencer.getExecutionId(),
          agentId: definition.id,
          acceptedAt: Date.now(),
        });

        const executionPrepared =
          shouldPersist && !recoveryInputs
            ? await runPreparationService.prepareExecutionAfterPersistence(
                conversationId,
                { ...registrationPrepared, incomingBatch }
              )
            : registrationPrepared;
        const { agentInvokeReq, contextHistoryEvents, effectiveOptions } = executionPrepared;

        logger.info('[FlowOrchestrator] dispatching to AgentRunner', { conversationId });
        const execution = agentRunner.run({
          conversationId,
          turnId,
          request: agentInvokeReq,
          history: contextHistoryEvents,
          newEvents: [...incomingBatch.events],
          options: effectiveOptions,
          hostPorts,
          runHandle: resolvedRunHandle,
          recoveryInputs,
          execution:
            command.kind === 'resume'
              ? {
                  kind: 'resume',
                  expectedCheckpointRevision: command.interaction.checkpointRevision,
                }
              : { kind: 'start' },
        });
        runnerDispatched = true;
        result = await execution.result;

        if (!shouldPersist) {
          logger.info(
            `Skipping persistence (persist=false), returning ${result.events?.length || 0} events in memory only`
          );
        } else {
          logger.info('AI events persisted incrementally from EventBus');
        }
      }
    } catch (error) {
      didThrow = true;
      transportEndReason = 'error';
      flowError = error;

      try {
        if (resumeClaim && !runAccepted) {
          await resumeClaim.release();
        } else if (runHandle && runAccepted && !runnerDispatched) {
          hostSession.createRunnerHostPorts().finishCheckpointWrites?.();
          if (recoveryInputs) {
            // 用户输入已经原子接纳，装配失败不能撤销它或清掉可继续的原输入。
            await runHandle.markPaused({ reason: 'execution_setup_failed' });
          } else {
            turnIdForTransportEnd = hostSession.publishAdmittedRunError(
              flowError,
              request,
              'FlowOrchestrator.preDispatch'
            );
            await hostSession.createRunnerHostPorts().drainPersistence();
            await runHandle.markFailed({
              errorCode: 'RUN_DISPATCH_FAILED',
              message: error instanceof Error ? error.message : String(error),
              recoverable: false,
            });
            await agentRunner.discardCheckpoint(runHandle.runId, conversationId);
            runtime.costCollector.release(runHandle.runId);
          }
        } else if (!runnerDispatched) {
          turnIdForTransportEnd = hostSession.emitPreAdmissionTransportError(flowError, request);
        }
      } catch (lifecycleError) {
        flowError = new FlowLifecycleSettlementError(error, lifecycleError);
      }
    }

    let settlementError: unknown;
    let didSettlementThrow = false;
    try {
      const runMeta = runIdForTransportEnd
        ? await runtime.supervisor.peek(runIdForTransportEnd)
        : null;
      const transportEndReasonMessage =
        result?.terminationReason === 'interrupted' ? runMeta?.errorIfAny?.message : undefined;
      await hostSession.finalize({
        request,
        result,
        didThrow,
        transportEndReason,
        transportEndReasonMessage,
        runStatus: runMeta?.status,
        turnIdHint: turnIdForTransportEnd,
      });
      executionCompletion?.complete();
    } catch (error) {
      didSettlementThrow = true;
      settlementError = error;
      executionCompletion?.fail(error);
    }

    if (didThrow) {
      if (didSettlementThrow) {
        throw new FlowLifecycleSettlementError(flowError, settlementError);
      }
      throw flowError;
    }
    if (didSettlementThrow) {
      throw settlementError;
    }
    if (!result) {
      throw new Error('Flow completed without a result');
    }
    return result;
  };
}

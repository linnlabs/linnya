/**
 * @file src/app-hosts/linnya/adapters/flow/flow.orchestrator.ts
 * @description Flow编排器
 * @description 轻量级编排器，负责按顺序调用各个业务服务，串联起整个对话流程。
 * @description 它不实现任何具体的业务逻辑，只负责协调调用。
 */

import { Logger } from 'src/shared/logger';
import { HistoryHandlerService } from 'src/app-hosts/linnya/adapters/flow/flow.history-handler.service';
import type { FlowAgentRunnerPort } from 'src/app-hosts/linnya/adapters/flow/flow.runner-handoff';
import { EventPersistenceCoordinator } from 'src/app-hosts/linnya/adapters/flow/flow.persistence';
import type {
  ConversationActiveRunResponse,
  ConversationInteractionResponseRequest,
  ConversationNextRequest,
  ConversationRunCancelResponse,
  ConversationRunSettlementResponse,
  ConversationRunContinueRequest,
  ConversationRunSteerDrainResponse,
  ConversationRunSteerRequest,
  ConversationRunSteerResponse,
  ConversationRunSteerWithdrawResponse,
} from '@app/schemas';
import { isRetiredDeepResearchAgentId } from '@app/schemas';
import { PendingUserInputRegistry } from './pending-user-inputs/pendingUserInputRegistry';
import {
  generateRuntimeEventId,
  ExecutionIdSchema,
  RunIdSchema,
  ToolCallIdSchema,
} from '@linnlabs/linnkit/contracts';
import type { runSupervisor } from '@linnlabs/linnkit/runtime-kernel';
import {
  FlowExecutionResult,
  type FlowRunAcceptance,
  SSESink,
} from 'src/app-hosts/linnya/adapters/flow/flow.schemas';
import { FlowRunPreparationService } from 'src/app-hosts/linnya/adapters/flow/flow.run-preparation.service';
import { FlowIncomingEventPreparer } from './incoming-events/orchestration/prepareFlowIncomingEventBatch';
import { projectActiveForegroundRun } from './interactive-run/functions/projectActiveForegroundRun';
import { buildInteractionResponseIncomingEvent } from './interactive-run/functions/buildInteractionResponseIncomingEvent';
import {
  createFlowExecutionCompletionRegistry,
  type FlowExecutionCompletionRegistry,
} from './interactive-run/orchestration/flowExecutionCompletionRegistry';
import {
  stopConversationFlowActivity,
  stopFlowRunAndWait,
} from './interactive-run/orchestration/stopConversationFlowActivity';
import { readForegroundRunSettlement } from './interactive-run/orchestration/readForegroundRunSettlement';
import type { FlowRuntimePort } from './flow.runtime';
import { continueFlowRun, continueFlowRunDetached } from './flow.run-continuation';
import {
  admitConversationAgentChoice,
  resolveConversationAgentPromptKey,
} from './functions/admitConversationAgentChoice';
import { USER_PAUSE_REASON } from '../../application/run-resumption';
import { RetiredAgentRunTerminatedError } from '../../agent-registry/assertAgentNewRunAvailable';
import { resolveCancellationReason, type DELEGATION_STOP } from '../../application/conversation-delegation';
import type { FlowCommand } from './definitions/flowCommand';
import type { ProjectMetadataReader } from './definitions/projectMetadataReader';
import { createFlowRunExecutor } from './orchestration/createFlowRunExecutor';

const logger = new Logger('FlowOrchestrator');

/**
 * @class FlowOrchestrator
 */
export class FlowOrchestrator {
  private readonly execute: ReturnType<typeof createFlowRunExecutor>;
  private readonly executionCompletions: FlowExecutionCompletionRegistry;

  /**
   * 构造函数
   *
   * @param {HistoryHandlerService} historyHandler - 历史处理服务，负责事件截断和追加
   * @param {AgentRunnerService} agentRunner - Agent 运行服务
   * @param {EventPersistenceCoordinator} persistenceCoordinator - 事件持久化协调器
   */
  constructor(
    historyHandler: HistoryHandlerService,
    private readonly agentRunner: FlowAgentRunnerPort,
    private readonly persistenceCoordinator: EventPersistenceCoordinator,
    incomingEventPreparer: FlowIncomingEventPreparer,
    private readonly runtime: FlowRuntimePort,
    readProjectMetadata: ProjectMetadataReader,
    private readonly pendingUserInputs: PendingUserInputRegistry = new PendingUserInputRegistry(),
  ) {
    const runPreparationService = new FlowRunPreparationService(
      historyHandler, incomingEventPreparer, readProjectMetadata,
    );
    this.executionCompletions = createFlowExecutionCompletionRegistry();
    this.execute = createFlowRunExecutor({
      agentRunner,
      persistenceCoordinator,
      incomingEventPreparer,
      runPreparationService,
      runtime,
      executionCompletions: this.executionCompletions,
      logger,
    });
  }

  /**
   * 执行下一轮对话
   *
   * 这是整个对话流程的入口，按照以下步骤协调各个服务：
   * 1. 初始化会话（如果需要）
   * 2. 处理历史事件（截断或追加）
   * 3. 构建AI上下文
   * 4. 根据模式，委托给相应的Runner执行
   *
   * @param {ConversationNextRequest} req - 对话请求对象，包含用户输入和配置
   * @param {SSESink} sseSink - SSE事件发送器，用于实时推送事件到前端
   * @param {AbortSignal} [signal] - 中断信号，用于取消执行
   * @param {Object} [options] - 🔥 新增：执行选项
   * @param {boolean} [options.persist=true] - 是否持久化事件到数据库
   * @returns {Promise<FlowExecutionResult>} 执行结果，包含会话ID、事件数组和步骤数
   *
   * Side-effects:
   * - 修改EventStore中的会话和事件数据（当 persist=true 时）
   * - 通过SSE向前端推送实时事件
   * - 可能触发AI模型调用和工具执行
   */
  async next(
    req: ConversationNextRequest,
    sseSink: SSESink,
    signal?: AbortSignal,
    options?: { persist?: boolean }
  ): Promise<FlowExecutionResult> {
    return this.execute(req, sseSink, signal, options, { kind: 'start' });
  }

  /**
   * 启动由 Host 持有的持久化执行。调用方连接在回执后结束不会取消 run。
   */
  async nextDetached(req: ConversationNextRequest, delivery?: Extract<FlowCommand, { kind: 'start' }>['delivery']): Promise<FlowRunAcceptance> {
    return this.executeDetached(admitConversationAgentChoice(req), { kind: 'start', delivery });
  }

  async respondInteraction(
    response: ConversationInteractionResponseRequest,
    sseSink: SSESink,
    signal?: AbortSignal
  ): Promise<FlowExecutionResult> {
    const prepared = await this.prepareInteractionResume(response);
    return this.execute(prepared.request, sseSink, signal, undefined, prepared.command);
  }

  /** interaction response durable commit 后由 Host 继续持有新的 execution。 */
  async respondInteractionDetached(
    response: ConversationInteractionResponseRequest
  ): Promise<FlowRunAcceptance> {
    const prepared = await this.prepareInteractionResume(response);
    return this.executeDetached(prepared.request, prepared.command);
  }

  private async prepareInteractionResume(
    response: ConversationInteractionResponseRequest
  ): Promise<{
    readonly request: ConversationNextRequest;
    readonly command: Extract<FlowCommand, { kind: 'resume' }>;
  }> {
    const runId = RunIdSchema.parse(response.run_id);
    const toolCallId = ToolCallIdSchema.parse(response.tool_call_id);
    const snapshot = (
      await this.runtime.supervisor.findActiveByConversation(response.conversation_id)
    ).find(run => run.runId === runId);
    if (!snapshot) {
      throw new Error(`Active run not found for interaction: ${response.run_id}`);
    }
    const turnId =
      typeof snapshot.metadata?.turnId === 'string' ? snapshot.metadata.turnId : undefined;
    if (!turnId) {
      throw new Error(`Run ${response.run_id} does not have a stable turnId`);
    }
    if (!snapshot.agentSpecId) {
      throw new Error(`Run ${response.run_id} does not have a stable Agent identity`);
    }
    await this.terminateRetiredAgentRun(snapshot, response.conversation_id);
    // 原运行描述冻结了开始时的版本键；用户改设置或删除 Agent 后，恢复仍回到同一版定义。
    const descriptor = await this.runtime.runDescriptors?.load(runId);
    const promptKey =
      descriptor?.request.promptKey ?? resolveConversationAgentPromptKey(snapshot.agentSpecId);
    const request: ConversationNextRequest = {
      conversation_id: response.conversation_id,
      project_id: response.project_id,
      new_events: [
        buildInteractionResponseIncomingEvent({
          response,
          turnId,
          eventId: generateRuntimeEventId(),
          timestamp: Date.now(),
        }),
      ],
      options: {
        turn_id: turnId,
        // resume 是同一逻辑 run 的新 execution，必须恢复原 Agent 路由；
        // 若省略，HistoryBuilder 会回退 default，回执和执行上下文都会漂移。
        promptKey,
        project_metadata: response.project_metadata,
        run_lane: 'foreground',
        event_visibility: 'conversation',
      },
    };
    return {
      request,
      command: {
        kind: 'resume',
        runId,
        interaction: {
          interactionId: response.interaction_id,
          toolCallId,
          checkpointRevision: response.checkpoint_revision,
          resumeToken: response.resume_token,
        },
      },
    };
  }

  async cancelRun(
    runId: string,
    conversationId: string,
    reason: string | typeof DELEGATION_STOP
  ): Promise<ConversationRunCancelResponse> {
    const admittedRunId = RunIdSchema.parse(runId);
    const settlement = await stopFlowRunAndWait({
      runId: admittedRunId,
      conversationId,
      reason: resolveCancellationReason(reason),
      runtime: {
        supervisor: this.runtime.supervisor,
        executionCompletions: this.executionCompletions,
        discardCheckpoint: targetRunId => this.agentRunner.discardCheckpoint(targetRunId, conversationId),
        releaseCost: targetRunId => this.runtime.costCollector.release(targetRunId),
      },
    });
    return settlement.outcome === 'cancelled'
      ? {
          success: true,
          run_id: admittedRunId,
          outcome: 'cancelled',
          terminal_status: 'cancelled',
        }
      : {
          success: true,
          run_id: admittedRunId,
          outcome: 'already_terminal',
          terminal_status: settlement.terminalStatus,
        };
  }

  async stopConversationActivityAndWait(conversationId: string): Promise<void> {
    await stopConversationFlowActivity({
      conversationId,
      runtime: {
        supervisor: this.runtime.supervisor,
        executionCompletions: this.executionCompletions,
        discardCheckpoint: runId => this.agentRunner.discardCheckpoint(runId, conversationId),
        releaseCost: runId => this.runtime.costCollector.release(runId),
      },
    });
  }

  async getActiveForegroundRun(conversationId: string): Promise<ConversationActiveRunResponse> {
    const runs = await this.runtime.supervisor.findActiveByConversation(conversationId);
    return projectActiveForegroundRun(conversationId, runs);
  }

  async pauseRun(
    runId: string,
    conversationId: string,
    expectedExecutionId: string,
    reason: string = USER_PAUSE_REASON
  ): Promise<ConversationActiveRunResponse> {
    const id = RunIdSchema.parse(runId);
    if (!(await this.runtime.runDescriptors?.exists(id)))
      throw new Error('Run has no durable continuation inputs');
    const snapshot = (await this.runtime.supervisor.findByConversation(conversationId)).find(
      run => run.runId === id
    );
    if (
      !snapshot ||
      snapshot.conversationId !== conversationId ||
      snapshot.parentRunId ||
      snapshot.metadata?.lane !== 'foreground'
    ) {
      throw new Error('Pause target is not a foreground root run of this conversation');
    }
    if (snapshot.metadata?.executionId !== expectedExecutionId)
      throw new Error('Pause execution identity is stale');
    const pending = this.executionCompletions.findPending(id);
    if (snapshot.status === 'running' || snapshot.status === 'pending') {
      if (!pending) throw new Error('Running Flow has no execution completion');
      await this.runtime.supervisor.pause(id, reason, ExecutionIdSchema.parse(expectedExecutionId));
    }
    if (pending) await pending;
    return this.getActiveForegroundRun(conversationId);
  }

  /**
   * 运行中插话。只接受本对话正在执行（含等待批准）的前台根运行；
   * 运行已结束或暂停时返回 accepted=false，由客户端改走下一次运行。
   */
  async steerRun(
    runId: string,
    request: ConversationRunSteerRequest
  ): Promise<ConversationRunSteerResponse> {
    const id = RunIdSchema.parse(runId);
    const snapshot = (await this.runtime.supervisor.findByConversation(request.conversation_id)).find(
      run => run.runId === id
    );
    if (
      !snapshot ||
      snapshot.parentRunId ||
      snapshot.metadata?.lane !== 'foreground' ||
      !['pending', 'running', 'awaiting_user'].includes(snapshot.status)
    ) {
      return { success: true, accepted: false };
    }
    this.pendingUserInputs.submit({
      runId: id,
      conversationId: request.conversation_id,
      inputId: request.input_id,
      content: request.content,
      submittedAt: Date.now(),
    });
    return { success: true, accepted: true, input_id: request.input_id };
  }

  withdrawSteer(
    runId: string,
    conversationId: string,
    inputId: string
  ): ConversationRunSteerWithdrawResponse {
    this.requirePendingInputOwner(runId, conversationId);
    return { success: true, outcome: this.pendingUserInputs.withdraw(runId, inputId) };
  }

  /** 取回没送达的插话；运行结束、暂停或要立即打断时由客户端调用。 */
  drainSteers(runId: string, conversationId: string): ConversationRunSteerDrainResponse {
    this.requirePendingInputOwner(runId, conversationId);
    return {
      success: true,
      inputs: this.pendingUserInputs.drain(runId).map(input => ({
        input_id: input.inputId,
        content: input.content,
        submitted_at: input.submittedAt,
      })),
    };
  }

  /** 供 AgentRunner 装配；同一份列表由路由写入、由 Linnkit 取用。 */
  get pendingUserInputRegistry(): PendingUserInputRegistry {
    return this.pendingUserInputs;
  }

  private requirePendingInputOwner(runId: string, conversationId: string): void {
    if (!this.pendingUserInputs.belongsTo(runId, conversationId)) {
      throw new Error('Pending user input run does not belong to this conversation');
    }
  }

  async continueRun(
    runId: string,
    command: ConversationRunContinueRequest,
    sink: SSESink
  ): Promise<FlowExecutionResult> {
    await this.terminateRetiredAgentRunById(runId, command.conversation_id);
    return continueFlowRun({
      runId,
      command,
      sink,
      runtime: this.runtime,
      runner: this.agentRunner,
      persistenceCoordinator: this.persistenceCoordinator,
      completions: this.executionCompletions,
    });
  }

  async continueRunDetached(
    runId: string,
    command: ConversationRunContinueRequest
  ): Promise<FlowRunAcceptance> {
    await this.terminateRetiredAgentRunById(runId, command.conversation_id);
    return continueFlowRunDetached({
      runId,
      command,
      runtime: this.runtime,
      runner: this.agentRunner,
      persistenceCoordinator: this.persistenceCoordinator,
      completions: this.executionCompletions,
      onExecutionFailure: error => {
        logger.error('[FlowOrchestrator] detached continuation failed after acceptance', {
          conversationId: command.conversation_id,
          runId,
          error: error instanceof Error ? error.message : String(error),
        });
      },
    });
  }

  /**
   * 已退役 Agent 没有可执行定义：其暂停或待审批的根运行在继续/响应时被取消并明确报告。
   * 不进入恢复兼容检查，也不换用其它 Agent 续跑；历史事实保留。
   */
  private async terminateRetiredAgentRun(
    run: Pick<runSupervisor.RunSnapshot, 'runId' | 'agentSpecId' | 'parentRunId'>,
    conversationId: string
  ): Promise<void> {
    if (run.parentRunId || !run.agentSpecId || !isRetiredDeepResearchAgentId(run.agentSpecId)) {
      return;
    }
    await this.cancelRun(run.runId, conversationId, 'agent_retired');
    throw new RetiredAgentRunTerminatedError();
  }

  private async terminateRetiredAgentRunById(runId: string, conversationId: string): Promise<void> {
    const run = (await this.runtime.supervisor.findByConversation(conversationId)).find(
      candidate => candidate.runId === runId
    );
    if (run) await this.terminateRetiredAgentRun(run, conversationId);
  }

  /** 批量核对时只观察收口屏障，不能用一段正在停止的工具阻塞其他对话。 */
  pendingExecution(runId: string): Promise<void> | undefined {
    return this.executionCompletions.findPending(RunIdSchema.parse(runId));
  }

  async getForegroundRunSettlement(
    conversationId: string,
    runId: string
  ): Promise<ConversationRunSettlementResponse> {
    return readForegroundRunSettlement({
      conversationId,
      runId: RunIdSchema.parse(runId),
      supervisor: this.runtime.supervisor,
      executionCompletions: this.executionCompletions,
    });
  }

  private executeDetached(
    request: ConversationNextRequest,
    command: FlowCommand
  ): Promise<FlowRunAcceptance> {
    return new Promise<FlowRunAcceptance>((resolve, reject) => {
      let accepted = false;
      const execution = this.execute(request, () => undefined, undefined, undefined, command, {
        onAccepted: acceptance => {
          accepted = true;
          resolve(acceptance);
        },
      });

      void execution
        .then(() => {
          if (!accepted) {
            reject(new Error('Flow completed without entering Host-owned execution'));
          }
        })
        .catch((error: unknown) => {
          if (!accepted) {
            reject(error);
            return;
          }
          logger.error('[FlowOrchestrator] detached execution failed after acceptance', {
            conversationId: request.conversation_id,
            error: error instanceof Error ? error.message : String(error),
          });
        });
    });
  }
}

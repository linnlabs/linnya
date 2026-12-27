import type {
  ConversationNextRequest,
  RuntimeEvent,
} from 'src/app-hosts/linnya/adapters/flow/flow.schemas';
import type { AgentInvokeRequest } from 'src/app-hosts/linnya/context/agent/contracts';
import { Logger } from 'src/shared/logger';
import { HistoryBuilder } from 'src/app-hosts/linnya/adapters/flow/flow.history-builder.service';
import { HistoryHandlerService } from 'src/app-hosts/linnya/adapters/flow/flow.history-handler.service';
import type { FlowExecutionResult } from 'src/app-hosts/linnya/adapters/flow/flow.schemas';
import type { FlowIncomingEventBatch } from './incoming-events/definitions/flowIncomingEventBatch';
import type { ProjectMetadataReader } from './definitions/projectMetadataReader';
import { FlowIncomingEventPreparer } from './incoming-events/orchestration/prepareFlowIncomingEventBatch';
import { isStandaloneRun } from './functions/isStandaloneRun';
import { resolveAgentHostEntry } from '../../agent-registry/resolveAgentHostEntry';
import { assertAgentNewRunAvailable } from '../../agent-registry/assertAgentNewRunAvailable';
import { resolveAgentRequestAdmission } from '../../agent-registry/resolveAgentRequestAdmission';

const logger = new Logger('FlowRunPreparationService');

export interface PreparedFlowRunInput {
  agentInvokeReq: AgentInvokeRequest;
  contextHistoryEvents: RuntimeEvent[];
  effectiveOptions: ConversationNextRequest['options'];
  incomingBatch: FlowIncomingEventBatch;
}

function selectHistoryBeforeReplacement(
  request: ConversationNextRequest,
  history: readonly RuntimeEvent[]
): RuntimeEvent[] {
  const targetId = request.options?.truncateFromMessageId;
  if (!targetId) return [...history];

  const targetIndex = history.findIndex(event => event.id === targetId);
  const target = targetIndex >= 0 ? history[targetIndex] : undefined;
  if (!target || target.type !== 'user_input') {
    throw new Error(
      `[FlowRunPreparationService] replacement target ${targetId} is not a user_input fact`
    );
  }
  return history.slice(0, targetIndex);
}

export type FlowRunPreparationResult =
  | {
      kind: 'persist_only';
      result: FlowExecutionResult;
      incomingBatch: FlowIncomingEventBatch;
    }
  | {
      kind: 'execute';
      prepared: PreparedFlowRunInput;
    };

/**
 * Flow host application layer 的 pre-run policy service。
 *
 * 中文备注：
 * - 这里拥有 run 之前的应用级策略：history read、persist_only、history isolation、
 *   request build、mode resolve；
 * - 它不拥有 EventBus/SSE/persistence host session，也不拥有 GraphExecutor/runtime 协议。
 */
export class FlowRunPreparationService {
  constructor(
    private readonly historyHandler: HistoryHandlerService,
    private readonly incomingEventPreparer: FlowIncomingEventPreparer,
    private readonly readProjectMetadata: ProjectMetadataReader
  ) {}

  async prepareForRun(
    req: ConversationNextRequest,
    conversationId: string,
    turnId: string,
    shouldPersist: boolean,
    activationKind: 'start' | 'resume' = 'start',
    deliveryContent?: string
  ): Promise<FlowRunPreparationResult> {
    // preparation 不修改 conversation/run/event 事实；replace 真正发生在 destination run
    // 注册后的 EventStore 事务中。图片 draft 可能在这里 materialize 为可回收的 managed file，
    // 但只有 admission 与 event/link 事务成功后才成为对话事实并释放 draft。
    const historyBeforeOperation = isStandaloneRun(req, shouldPersist)
      ? []
      : await this.historyHandler.readHistory(conversationId);
    const incomingBatch = await this.incomingEventPreparer.prepare({
      request: req,
      conversationId,
      turnId,
      historyBeforeTruncate: historyBeforeOperation,
      shouldPersist,
    });

    if (req.options?.persist_only === true) {
      logger.info(
        `[FlowRunPreparationService] persist_only=true, skipping execution. conversationId=${conversationId}`
      );
      return {
        kind: 'persist_only',
        result: {
          conversation_id: conversationId,
          events: [],
          stepCount: 0,
        },
        incomingBatch,
      };
    }

    const intendedPostOperationHistory = selectHistoryBeforeReplacement(
      req,
      historyBeforeOperation
    );
    return {
      kind: 'execute',
      prepared: await this.buildPreparedRunInput(
        req,
        conversationId,
        incomingBatch,
        intendedPostOperationHistory,
        activationKind === 'start',
        deliveryContent
      ),
    };
  }

  async prepareExecutionAfterPersistence(
    conversationId: string,
    admitted: PreparedFlowRunInput
  ): Promise<PreparedFlowRunInput> {
    const persistedHistory = await this.historyHandler.readHistory(conversationId);
    const incomingIds = new Set(admitted.incomingBatch.events.map(event => event.id));
    const contextHistory = persistedHistory.filter(event => !incomingIds.has(event.id));
    logger.info(`Processed events: ${persistedHistory.length} events in history after operation`);
    // 接纳结果是原运行输入；持久化后的历史刷新不能重新构建请求而丢失业务接纳字段。
    return {
      ...admitted,
      contextHistoryEvents:
        admitted.effectiveOptions?.history_mode === 'isolated' ? [] : contextHistory,
    };
  }

  private async buildPreparedRunInput(
    req: ConversationNextRequest,
    conversationId: string,
    incomingBatch: FlowIncomingEventBatch,
    postOperationHistory: readonly RuntimeEvent[],
    admitNewRequest: boolean,
    deliveryContent?: string
  ): Promise<PreparedFlowRunInput> {
    const contextOptions = req.options;
    const isHistoryIsolated = contextOptions?.history_mode === 'isolated';
    const contextHistoryEvents = isHistoryIsolated ? [] : [...postOperationHistory];
    const effectiveOptions = isHistoryIsolated
      ? {
          ...(contextOptions ?? {}),
          conversationHistory: [],
        }
      : contextOptions;

    if (isHistoryIsolated) {
      logger.info(
        `[FlowRunPreparationService] Isolated history mode, clearing context history (postOp=${postOperationHistory.length} -> contextHistory=0) and options.conversationHistory=[]`
      );
    }

    logger.info('[FlowRunPreparationService] runner selection', {
      conversationId,
      postOpHistoryCount: postOperationHistory.length,
      contextHistoryCount: contextHistoryEvents.length,
      historyMode: contextOptions?.history_mode,
    });

    // 后台新轮没有首问。只把正文交给 Agent 接纳（例如研究范围），模型从持久围栏读取，
    // 不能复制上次用户的输入。交互恢复执行时使用原 descriptor，可能从来没有过用户消息。
    const resumeWithoutUser = !admitNewRequest && !contextHistoryEvents.some(event => event.type === 'user_input');
    const builtRequest = deliveryContent !== undefined || resumeWithoutUser
      ? HistoryBuilder.buildWithoutUserInput(conversationId, effectiveOptions, deliveryContent)
      : HistoryBuilder.buildForAgent(
          conversationId,
          [...incomingBatch.events],
          contextHistoryEvents,
          effectiveOptions
        );

    if (!builtRequest) {
      throw new Error('Failed to build Agent request from events or history');
    }

    if (admitNewRequest) assertAgentNewRunAvailable(builtRequest.promptKey);
    const agentInvokeReq = admitNewRequest
      ? resolveAgentRequestAdmission(await this.withStoredProject(builtRequest, req.project_id), {
          history: contextHistoryEvents,
          hostToolCall: effectiveOptions?.host_tool_call,
        })
      : builtRequest;

    const hostToolCall = admitNewRequest
      ? resolveAgentHostEntry(
          agentInvokeReq,
          effectiveOptions?.host_tool_call,
          contextHistoryEvents
        )
      : effectiveOptions?.host_tool_call;

    return {
      agentInvokeReq: deliveryContent === undefined ? agentInvokeReq : { ...agentInvokeReq, query: '' },
      contextHistoryEvents,
      effectiveOptions: hostToolCall
        ? { ...effectiveOptions, host_tool_call: hostToolCall }
        : effectiveOptions,
      incomingBatch,
    };
  }

  /**
   * 所有入口在这里汇合，项目名称、描述以数据库为准：有的入口只带编号，界面带来的也可能是改名前的。
   * 接纳后随原请求冻结，继续与审批响应不重读，所以改动从下一条消息生效。
   */
  private async withStoredProject(
    request: AgentInvokeRequest,
    conversationProjectId: string | undefined
  ): Promise<AgentInvokeRequest> {
    const metadataId = request.project_metadata?.id;
    const projectId = conversationProjectId ?? metadataId;
    if (!projectId) return request;
    const project = await this.readProjectMetadata(projectId);
    // 名称、目录和文件清单来自同一份界面上下文，不能把上一个项目的材料带进当前会话。
    if (metadataId && metadataId !== projectId) {
      return { ...request, project_metadata: project, document_list: undefined };
    }
    return project ? { ...request, project_metadata: project } : request;
  }
}

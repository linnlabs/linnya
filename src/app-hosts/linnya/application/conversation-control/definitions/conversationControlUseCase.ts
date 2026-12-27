import type { AuditControlPort } from 'src/domains/audit';
import type { SkillManagementPort } from 'src/features/skills';
import type { ConversationDecisions } from '../../conversation-decisions';
import type { ProjectLifecyclePort } from 'src/domains/projects';
import type { ConversationControlDecisionsResponse, ConversationControlSkillsResponse } from '@app/schemas';
import type {
  ConversationControlCommandApprovalsRequest,
  ConversationControlCommandApprovalsResponse,
  ConversationControlAuditRequest,
  ConversationControlAuditLevelResponse,
  ConversationControlAuditResponse,
  ConversationControlCommandRequest,
  ConversationControlCommandsRequest,
  ConversationControlCommandsResponse,
  ConversationControlListRequest,
  ConversationControlListResponse,
  ConversationControlModelSummary,
  ConversationControlModelsRequest,
  ConversationControlProjectsRequest,
  ConversationControlProjectsResponse,
  ConversationControlModelsResponse,
  ConversationControlMessagesRequest,
  ConversationControlMessagesResponse,
  ConversationControlRespondRequest,
  QuestionnaireAnswers,
  ConversationControlRespondResponse,
  ConversationControlResumeRequest,
  ConversationControlResumeResponse,
  ConversationControlResultRequest,
  ConversationControlResultResponse,
  ConversationControlSendRequest,
  ConversationControlSendResponse,
  ConversationControlStatusRequest,
  ConversationControlStatusResponse,
  ConversationControlStopRequest,
  ConversationControlStopResponse,
  ConversationControlToolDescriptor,
  ConversationControlToolName,
  ConversationControlToolsRequest,
  ConversationControlToolsResponse,
  ConversationHistoryListItem,
  ConversationInteractionResponseRequest,
  ConversationNextRequest,
  ConversationRunContinueRequest,
  ConversationRunCancelResponse,
  ConversationSelectedAgentId,
  ConversationUiMessage,
  LINNYA_COMMAND_TOOL_NAME,
  ToolOutputBlobId,
} from '@app/schemas';
import type { CommandApprovalControlPort } from 'src/domains/commands';
import type { LinnyaCommandRuntimePort } from '../../linnya-command';
import type { ExternalCommandApprovalPort } from './externalCommandApproval';
import type { ExecutionAuditExportUseCase } from '../../execution-audit-export';
import type {
  ModelRuntimeAvailability,
  SelectableModelCapability,
} from '../../model-runtime-availability';

export interface ConversationControlFlowAcceptance {
  readonly conversationId: string;
  readonly incomingEventIds: readonly string[];
  readonly turnId: string;
  readonly runId: string;
  readonly executionId: string;
  readonly agentId: string;
  readonly acceptedAt: number;
}

export interface ConversationControlFlowPort {
  start(request: ConversationNextRequest): Promise<ConversationControlFlowAcceptance>;
  pendingExecution(runId: string): Promise<void> | undefined;
  respond(
    request: ConversationInteractionResponseRequest
  ): Promise<ConversationControlFlowAcceptance>;
  resume(
    runId: string,
    request: ConversationRunContinueRequest
  ): Promise<ConversationControlFlowAcceptance>;
  stop(
    runId: string,
    conversationId: string,
    reason: string
  ): Promise<ConversationRunCancelResponse>;
}

export interface ConversationControlRunRecord {
  readonly runId: string;
  readonly parentRunId?: string;
  readonly agentSpecId?: string;
  readonly conversationId: string;
  readonly status:
    | 'pending'
    | 'running'
    | 'awaiting_user'
    | 'paused'
    | 'completed'
    | 'failed'
    | 'cancelled';
  readonly currentNode?: string;
  readonly startedAt: number;
  readonly updatedAt: number;
  readonly pausedAt?: number;
  readonly pauseReason?: string;
  /** 当前 execution 的 Graph 步数；有生命周期观测时提供，不能用累计 checkpoint 冒认。 */
  readonly executionStepsUsed?: number;
  /** 同一逻辑 run 跨 execution 的累计步数。 */
  readonly runIterationsUsed?: number;
  readonly iterationsUsed?: number;
  readonly errorIfAny?: {
    readonly errorCode: string;
    readonly message: string;
    readonly recoverable: boolean;
  };
  readonly metadata?: Record<string, unknown>;
}

export interface ConversationControlRunPort {
  findByConversation(conversationId: string): Promise<readonly ConversationControlRunRecord[]>;
}

export interface ConversationControlExecutionProgressSnapshot {
  readonly savedAt: number;
  readonly currentNode?: string;
  readonly runIterationsUsed?: number;
}

export interface ConversationControlExecutionProgressPort {
  read(runId: string): Promise<ConversationControlExecutionProgressSnapshot | null>;
  /** 终态 checkpoint 已清理时，从保留的 execution telemetry 读取最近一次执行步数。 */
  readLatestExecutionSteps?(conversationId: string, runId: string): Promise<number | undefined>;
}

export interface ConversationControlModelCatalogPort {
  list(): {
    readonly chat: readonly ConversationControlModelSummary[];
    readonly imageGeneration: readonly ConversationControlModelSummary[];
  };
  evaluate(
    modelId: string,
    capability: SelectableModelCapability
  ): ModelRuntimeAvailability | undefined;
}

export type ConversationControlMessageWindow =
  | {
      readonly status: 'ready';
      readonly conversation_id: string;
      readonly messages: readonly ConversationUiMessage[];
      readonly has_more_before: boolean;
      readonly has_more_after: boolean;
      readonly prev_cursor?: number;
      readonly next_cursor?: number;
      readonly revision: number;
    }
  | {
      readonly status: 'preparing';
      readonly conversation_id: string;
    }
  | {
      readonly status: 'anchor-not-found';
      readonly conversation_id: string;
      readonly anchor_message_id?: string;
      readonly run_id?: string;
    };

export type ConversationControlRunFinalAnswer =
  | {
      readonly status: 'ready';
      readonly conversation_id: string;
      readonly message: Extract<ConversationUiMessage, { message_type: 'final_answer' }> | null;
    }
  | {
      readonly status: 'preparing';
      readonly conversation_id: string;
    };

export interface ConversationControlHistoryPort {
  list(query: {
    readonly limit: number;
    readonly cursor?: string;
    readonly search?: string;
    readonly projectId?: string;
  }): Promise<{
    readonly conversations: readonly ConversationHistoryListItem[];
    readonly next_cursor?: string;
    readonly has_more: boolean;
  }>;
  readTail(conversationId: string, limit: number): Promise<ConversationControlMessageWindow>;
  readBefore(
    conversationId: string,
    cursor: number,
    limit: number
  ): Promise<ConversationControlMessageWindow>;
  readAfter(
    conversationId: string,
    cursor: number,
    limit: number
  ): Promise<ConversationControlMessageWindow>;
  readRunFinalAnswer(
    conversationId: string,
    runId: string
  ): Promise<ConversationControlRunFinalAnswer>;
  readConversationProjectId(conversationId: string): Promise<string | null | undefined>;
  readSelectedAgent(conversationId: string): Promise<ConversationSelectedAgentId | null>;
  updateSelectedAgent(
    conversationId: string,
    selectedAgentId: ConversationSelectedAgentId,
    projectId?: string
  ): Promise<boolean>;
  /** CLI 工具调用新建的会话：运行前写入身份行、标题与 Linnya CLI 入口标记。 */
  materializeCliToolSession(input: {
    readonly conversationId: string;
    readonly projectId: string;
    readonly title: string;
  }): Promise<void>;
  /**
   * `send` 新建的会话：运行前写入身份行与标题。不写 Linnya CLI 入口标记，
   * 只给项目的工具调用才不会续用到这段交给 Linnya Agent 的对话里。
   */
  materializeCliSendConversation(input: {
    readonly conversationId: string;
    readonly projectId: string;
    readonly title: string;
  }): Promise<void>;
}

/** 外部入口能登记的工具：`linnya tools` 清单里的，加上直接运行命令用的那一个。 */
export type ConversationControlRunnableToolName = ConversationControlToolName | typeof LINNYA_COMMAND_TOOL_NAME;

export interface ConversationControlToolCatalogPort {
  describe(
    toolNames: readonly ConversationControlToolName[]
  ): readonly ConversationControlToolDescriptor[];
  /** 复用工具 owner 的参数准入，非法参数须在 Flow 副作用之前返回。 */
  validateArguments(
    toolName: ConversationControlRunnableToolName,
    args: Readonly<Record<string, unknown>>
  ): { readonly success: boolean; readonly error?: string };
}

/**
 * 会话工作目录的本机路径。命令的截图、导出文件写在这里，外部调用方需要直接读取；
 * 路径只进入给命令行调用方的回执。
 */
export interface ConversationControlConversationDirectoryPort {
  resolveLocalPath(conversationId: string): Promise<string>;
}

/** 已按受管图片账本复核的图片读取；Host 没有图片存储时缺省。 */
export interface ConversationControlAttachmentImagePort {
  readImage(assetId: string): Promise<{ readonly byteLength: number; readonly bytes: Uint8Array }>;
}

export interface ConversationControlUseCasePorts {
  readonly skills?: SkillManagementPort;
  /** 会话运行时没有决策卡时缺省。 */
  readonly decisions?: Pick<ConversationDecisions, 'readExternal'>;
  readonly attachmentImages?: ConversationControlAttachmentImagePort;
  readonly flow: ConversationControlFlowPort;
  readonly runs: ConversationControlRunPort;
  readonly executionProgress: ConversationControlExecutionProgressPort;
  readonly models: ConversationControlModelCatalogPort;
  readonly projects: Pick<ProjectLifecyclePort, 'list' | 'get' | 'create' | 'update' | 'deleteEmpty'>;
  readonly history: ConversationControlHistoryPort;
  readonly tools: ConversationControlToolCatalogPort;
  /** 直接运行的 `linnya` 命令：运行前先问能不能从外面运行、要读哪些文件。 */
  readonly commands: Pick<LinnyaCommandRuntimePort, 'check'>;
  /** CLI 根工具调用不接收实例参数，归属与来源只由归档 reader 验证。 */
  readToolOutputSourceName(input: {
    readonly context: { readonly conversationId: string };
    readonly blobId: ToolOutputBlobId;
  }): Promise<string>;
  readonly conversationDirectories: ConversationControlConversationDirectoryPort;
  readonly audit: ExecutionAuditExportUseCase;
  readonly commandApprovals: CommandApprovalControlPort;
  readonly externalCommandApproval: ExternalCommandApprovalPort;
  readonly auditControl: AuditControlPort;
  readonly createConversationId: () => string;
  readonly now: () => number;
}

/** Host 内部从总览回答。外部控制协议仍只接收原有的 respond 命令。 */
export interface QuestionnaireReply {
  readonly command: 'answer_questionnaire';
  readonly conversation_id: string;
  readonly expected_run_id: string;
  readonly expected_interaction_id: string;
  readonly answers: QuestionnaireAnswers | null;
}

export interface ConversationControlUseCase {
  execute(
    request: ConversationControlCommandRequest, connection?: AbortSignal
  ): Promise<
    | ConversationControlSkillsResponse
    | ConversationControlDecisionsResponse
    | ConversationControlCommandApprovalsResponse
    | ConversationControlSendResponse
    | ConversationControlModelsResponse
    | ConversationControlProjectsResponse
    | ConversationControlListResponse
    | ConversationControlMessagesResponse
    | ConversationControlStatusResponse
    | ConversationControlResumeResponse
    | ConversationControlRespondResponse
    | ConversationControlStopResponse
    | ConversationControlResultResponse
    | ConversationControlAuditResponse
    | ConversationControlAuditLevelResponse
    | ConversationControlToolsResponse
    | ConversationControlCommandsResponse
  >;
  commandApprovals(request: ConversationControlCommandApprovalsRequest): Promise<ConversationControlCommandApprovalsResponse>;
  send(request: ConversationControlSendRequest): Promise<ConversationControlSendResponse>;
  projects(
    request: ConversationControlProjectsRequest
  ): Promise<ConversationControlProjectsResponse>;
  models(request: ConversationControlModelsRequest): Promise<ConversationControlModelsResponse>;
  list(request: ConversationControlListRequest): Promise<ConversationControlListResponse>;
  messages(
    request: ConversationControlMessagesRequest
  ): Promise<ConversationControlMessagesResponse>;
  status(request: ConversationControlStatusRequest): Promise<ConversationControlStatusResponse>;
  resume(request: ConversationControlResumeRequest): Promise<ConversationControlResumeResponse>;
  respond(request: ConversationControlRespondRequest | QuestionnaireReply): Promise<ConversationControlRespondResponse>;
  stop(request: ConversationControlStopRequest): Promise<ConversationControlStopResponse>;
  result(request: ConversationControlResultRequest): Promise<ConversationControlResultResponse>;
  audit(request: ConversationControlAuditRequest): Promise<ConversationControlAuditResponse>;
  tools(
    request: ConversationControlToolsRequest
  ): Promise<ConversationControlToolsResponse>;
  commands(
    request: ConversationControlCommandsRequest, connection?: AbortSignal
  ): Promise<ConversationControlCommandsResponse>;
}

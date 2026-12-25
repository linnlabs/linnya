import { createHash } from 'node:crypto';
import { controlSkills } from './controlSkills';
import { controlProjects, requireProject } from './controlProjects';
import {
  CONVERSATION_CONTROL_CORE_CLI_TOOL_NAME,
  CONVERSATION_CONTROL_PLUGIN_CLI_TOOL_NAME,
  CONVERSATION_CONTROL_SCHEMA_VERSION,
  parseToolOutputBlobId,
  type ConversationControlCommandRequest,
  type ConversationControlListRequest,
  type ConversationControlModelsRequest,
  type ConversationControlMessagesRequest,
  type ConversationControlRespondRequest,
  type ConversationControlResumeRequest,
  type ConversationControlResultRequest,
  type ConversationControlSendRequest,
  type ConversationControlStatusRequest,
  type ConversationControlStopRequest,
  type ConversationControlToolsRequest,
  type ConversationControlToolsResponse,
  type ConversationNextRequest,
} from '@app/schemas';
import { ConversationControlError } from '../definitions/conversationControlError';
import { RunRuntimeCompatibilityError } from '../../run-resumption';
import type {
  ConversationControlFlowAcceptance,
  ConversationControlMessageWindow,
  ConversationControlUseCase,
  ConversationControlUseCasePorts,
} from '../definitions/conversationControlUseCase';
import {
  blocksForegroundAdmission,
  selectLatestTerminalRun,
  selectStatusRun,
  selectStopRun,
} from '../functions/selectForegroundRun';
import { externalSender } from '../functions/externalSender';
import { formatCliToolCallMessage } from '../functions/formatCliToolCallMessage';
import { readPendingInteraction } from '../functions/readPendingInteraction';
import { projectRunStatus } from '../functions/projectRunStatus';
import { projectInteractionResponse } from '../functions/projectInteractionResponse';
import { projectExecutionAuditResponse } from '../functions/projectExecutionAudit';
import { projectActiveExecutionProgress } from '../functions/projectActiveExecutionProgress';
import { selectRunResumeTarget } from '../functions/selectRunResumeTarget';
import { controlCommandApprovals, readCommandApprovals } from './controlCommandApprovals';
import { createConversationControlToolAccess } from '../store/conversationControlToolAccess';
import {
  assertCliToolAvailable, assertCliToolCallAllowed, assertOfflineCliToolOutputAllowed, selectCliTools,
} from '../functions/cliToolAccess';
import {
  CLI_TOOL_SESSION_LOOKUP_LIMIT,
  formatCliSendTitle,
  formatCliToolSessionTitle,
  listCliToolSessionCandidates,
  selectReusableCliToolSession,
} from '../functions/cliToolSession';

function firstIncomingEventId(acceptance: ConversationControlFlowAcceptance): string {
  const eventId = acceptance.incomingEventIds[0];
  if (!eventId) {
    throw new ConversationControlError(
      'internal_error',
      `Run ${acceptance.runId} was accepted without a committed incoming event`
    );
  }
  return eventId;
}

function assertModelAvailable(
  ports: ConversationControlUseCasePorts,
  modelId: string,
  capability: 'chat' | 'image_generation'
): void {
  const availability = ports.models.evaluate(modelId, capability);
  if (!availability) {
    throw new ConversationControlError('invalid_request', `Model ${modelId} does not exist`);
  }
  if (!availability.available) {
    throw new ConversationControlError(
      'invalid_request',
      `Model ${modelId} is unavailable for ${capability}: ${availability.reason}`
    );
  }
}

function buildSendRequest(
  request: ConversationControlSendRequest,
  conversationId: string,
  timestamp: number
): ConversationNextRequest {
  return {
    conversation_id: conversationId,
    project_id: request.project_id,
    new_events: [
      {
        type: 'user_input',
        timestamp,
        content: request.message,
        source: 'user',
        metadata: { sender: externalSender(request.executor_name) },
      },
    ],
    options: {
      model_id: request.model_id,
      imageGenerationModelId: request.image_generation_model_id,
      reasoning_effort: request.reasoning_effort,
      selected_agent_id: request.selected_agent_id,
      project_metadata: request.project_id ? { id: request.project_id } : undefined,
      run_lane: 'foreground',
      event_visibility: 'conversation',
      research_scope: request.research_scope,
    },
  };
}

async function resolveConversationProjectId(
  ports: ConversationControlUseCasePorts,
  request: Pick<ConversationControlSendRequest, 'conversation_id' | 'project_id'>
): Promise<string | undefined> {
  if (!request.conversation_id) {
    if (request.project_id !== undefined) requireProject(ports.projects, request.project_id);
    return request.project_id;
  }

  const persistedProjectId = await ports.history.readConversationProjectId(request.conversation_id);
  if (persistedProjectId === undefined) {
    throw new ConversationControlError(
      'invalid_request',
      `Conversation ${request.conversation_id} does not exist`
    );
  }
  if (request.project_id && request.project_id !== persistedProjectId) {
    throw new ConversationControlError(
      'invalid_request',
      `Conversation ${request.conversation_id} belongs to another Workspace project`
    );
  }
  // 续跑和审批均继承持久化作用域；无项目聊天仍合法，但不能借续跑迁移项目。
  return persistedProjectId ?? undefined;
}

/** CLI 刚完成的工具调用在最近窗口内；更早的消息改用 messages 定位后再读。 */
const READ_ATTACHMENT_MESSAGE_WINDOW = 200;

async function readToolMessageAttachment(
  ports: ConversationControlUseCasePorts,
  request: Extract<ConversationControlToolsRequest, { action: 'read_attachment' }>
): Promise<ConversationControlToolsResponse> {
  if (!ports.attachmentImages) {
    throw new ConversationControlError('capability_unavailable', 'Attachment images are unavailable in this Host');
  }
  const window = await ports.history.readTail(request.conversation_id, READ_ATTACHMENT_MESSAGE_WINDOW);
  const message = window.status === 'ready'
    ? window.messages.find(item => item.message_id === request.message_id)
    : undefined;
  if (!message || message.message_type !== 'tool_calls') {
    throw new ConversationControlError(
      'result_unavailable',
      `Tool message ${request.message_id} is not among the latest ${READ_ATTACHMENT_MESSAGE_WINDOW} messages of conversation ${request.conversation_id}`
    );
  }
  const attachment = message.attachments?.find(item => item.id === request.attachment_id);
  if (!attachment) {
    throw new ConversationControlError(
      'invalid_request',
      `Tool message ${request.message_id} has no attachment ${request.attachment_id}`
    );
  }
  const image = await ports.attachmentImages.readImage(attachment.assetId);
  const bytes = Buffer.from(image.bytes);
  if (image.byteLength !== attachment.byteLength
    || createHash('sha256').update(bytes).digest('hex') !== attachment.sha256) {
    throw new ConversationControlError('result_unavailable', `Attachment ${attachment.id} content does not match its record`);
  }
  return {
    schema_version: CONVERSATION_CONTROL_SCHEMA_VERSION,
    ok: true,
    command: 'tools',
    action: 'read_attachment',
    attachment,
    content_base64: bytes.toString('base64'),
  };
}

function buildToolRequest(input: {
  readonly request: Extract<ConversationControlToolsRequest, { action: 'call' }>;
  readonly conversationId: string;
  readonly projectId: string;
  readonly timestamp: number;
}): ConversationNextRequest {
  return {
    conversation_id: input.conversationId,
    project_id: input.projectId,
    new_events: [
      {
        type: 'user_input',
        timestamp: input.timestamp,
        content: formatCliToolCallMessage(input.request.tool_name, input.request.args),
        source: 'user',
        metadata: { sender: externalSender(input.request.executor_name) },
      },
    ],
    options: {
      project_metadata: { id: input.projectId },
      run_lane: 'foreground',
      event_visibility: 'conversation',
      host_tool_call: {
        tool_name: input.request.tool_name,
        args: input.request.args,
        completion_mode: 'yield_after_batch',
      },
    },
  };
}

function projectMessages(
  request: ConversationControlMessagesRequest,
  window: ConversationControlMessageWindow
) {
  if (window.status === 'anchor-not-found') {
    throw new ConversationControlError(
      'internal_error',
      'Unexpected anchor-not-found message window'
    );
  }
  if (window.status === 'preparing') {
    return {
      schema_version: CONVERSATION_CONTROL_SCHEMA_VERSION,
      ok: true as const,
      command: 'messages' as const,
      status: 'preparing' as const,
      conversation_id: request.conversation_id,
    };
  }
  return {
    schema_version: CONVERSATION_CONTROL_SCHEMA_VERSION,
    ok: true as const,
    command: 'messages' as const,
    status: 'ready' as const,
    conversation_id: request.conversation_id,
    messages: [...window.messages],
    has_more_before: window.has_more_before,
    has_more_after: window.has_more_after,
    prev_cursor: window.prev_cursor,
    next_cursor: window.next_cursor,
    revision: window.revision,
  };
}

async function readInteractionWindow(
  ports: ConversationControlUseCasePorts,
  conversationId: string
): Promise<ConversationControlMessageWindow> {
  return ports.history.readTail(conversationId, 200);
}

async function projectStatusResponse(
  ports: ConversationControlUseCasePorts,
  request: ConversationControlStatusRequest
) {
  const runs = await ports.runs.findByConversation(request.conversation_id);
  const run = selectStatusRun(request.conversation_id, runs, request.expected_run_id);
  if (!run) {
    return {
      schema_version: CONVERSATION_CONTROL_SCHEMA_VERSION,
      ok: true as const,
      command: 'status' as const,
      conversation_id: request.conversation_id,
      run: null,
    };
  }

  let projectedRun = projectActiveExecutionProgress(
    run,
    run.status === 'running' ? await ports.executionProgress.read(run.runId) : null
  );
  if (run.status !== 'running') {
    try {
      const executionStepsUsed = await ports.executionProgress.readLatestExecutionSteps?.(
        request.conversation_id,
        run.runId
      );
      if (executionStepsUsed !== undefined) {
        projectedRun = { ...projectedRun, executionStepsUsed };
      }
    } catch {
      // Telemetry 只补充终态 execution 步数；读取失败不能影响 RunRegistry 的权威状态。
    }
  }

  const window =
    projectedRun.status === 'awaiting_user'
      ? await readInteractionWindow(ports, request.conversation_id)
      : undefined;
  const interaction = window ? readPendingInteraction(projectedRun, window) : undefined;
  const finalAnswer =
    projectedRun.status === 'completed'
      ? await ports.history.readRunFinalAnswer(request.conversation_id, projectedRun.runId)
      : undefined;
  return {
    schema_version: CONVERSATION_CONTROL_SCHEMA_VERSION,
    ok: true as const,
    command: 'status' as const,
    conversation_id: request.conversation_id,
    run: projectRunStatus(
      projectedRun,
      interaction,
      finalAnswer?.status === 'ready' && finalAnswer.message !== null,
      readCommandApprovals(ports, request.conversation_id, projectedRun.runId, runs),
    ),
  };
}

/** 只给项目的工具调用找可续用的 CLI 会话；归属和是否正在运行都要读各段候选的运行记录。 */
async function findReusableCliToolSession(
  ports: ConversationControlUseCasePorts,
  projectId: string,
  executorName: string | undefined,
): Promise<string | undefined> {
  const { conversations } = await ports.history.list({
    limit: CLI_TOOL_SESSION_LOOKUP_LIMIT,
    projectId,
  });
  const candidates = await Promise.all(
    listCliToolSessionCandidates(conversations, { projectId, now: ports.now() }).map(async conversation => ({
      conversation,
      runs: await ports.runs.findByConversation(conversation.conversation_id),
    })),
  );
  return selectReusableCliToolSession(candidates, executorName);
}

export function createConversationControlUseCase(
  ports: ConversationControlUseCasePorts
): ConversationControlUseCase {
  const toolAccess = createConversationControlToolAccess();
  const useCase: ConversationControlUseCase = {
    async execute(request: ConversationControlCommandRequest) {
      switch (request.command) {
        case 'skills': return controlSkills(ports.skills, request.request);
        case 'command_approvals':
          return useCase.commandApprovals(request);
        case 'send':
          return useCase.send(request);
        case 'models':
          return useCase.models(request);
        case 'projects':
          return useCase.projects(request);
        case 'list':
          return useCase.list(request);
        case 'messages':
          return useCase.messages(request);
        case 'status':
          return useCase.status(request);
        case 'resume':
          return useCase.resume(request);
        case 'respond':
          return useCase.respond(request);
        case 'stop':
          return useCase.stop(request);
        case 'result':
          return useCase.result(request);
        case 'audit_level': {
          if (!ports.auditControl.available) {
            throw new ConversationControlError('capability_unavailable', '生产环境不提供审计');
          }
          if (request.level !== undefined) ports.auditControl.setLevel(request.level);
          return { schema_version: 1, ok: true, command: 'audit_level', level: ports.auditControl.level };
        }
        case 'audit':
          return useCase.audit(request);
        case 'tools':
          return useCase.tools(request);
      }
    },

    commandApprovals: request => controlCommandApprovals(ports, request),

    async send(request) {
      if (request.model_id) {
        assertModelAvailable(ports, request.model_id, 'chat');
      } else if (ports.models.list().chat.length === 0) {
        // 发消息是请 Linnya 自己的 Agent 作答，必须有聊天模型。只用外部 Agent 的安装可以一个模型都
        // 不配：在这里说明原因和出路，不让运行接纳阶段的内部错误原样交给调用方。
        throw new ConversationControlError(
          'capability_unavailable',
          'Linnya has no chat model configured, so its own Agent cannot answer `send`. '
            + 'Use `linnya tools call` to read and write documents directly (it needs no model), '
            + 'or ask the user to add a model in Linnya Settings.'
        );
      }
      if (request.image_generation_model_id) {
        assertModelAvailable(ports, request.image_generation_model_id, 'image_generation');
      }
      const conversationId = request.conversation_id ?? ports.createConversationId();
      const existingRuns = await ports.runs.findByConversation(conversationId);
      if (existingRuns.some(blocksForegroundAdmission)) {
        throw new ConversationControlError(
          'conversation_busy',
          `Conversation ${conversationId} already has an active foreground run`,
          true
        );
      }
      const projectId = await resolveConversationProjectId(ports, request);
      if (!request.conversation_id && projectId) {
        await ports.history.materializeCliSendConversation({
          conversationId,
          projectId,
          title: formatCliSendTitle(request.message),
        });
      }
      const selectedAgentId = request.selected_agent_id
        ?? (request.conversation_id
          ? await ports.history.readSelectedAgent(request.conversation_id) ?? undefined
          : undefined);
      if (request.selected_agent_id) {
        const updated = await ports.history.updateSelectedAgent(
          conversationId,
          request.selected_agent_id,
          projectId
        );
        if (!updated) {
          throw new ConversationControlError(
            'internal_error',
            `Failed to persist selected Agent for conversation ${conversationId}`
          );
        }
      }
      const acceptance = await ports.flow.start(
        buildSendRequest({ ...request, project_id: projectId, selected_agent_id: selectedAgentId },
          conversationId, ports.now())
      );
      return {
        schema_version: CONVERSATION_CONTROL_SCHEMA_VERSION,
        ok: true,
        command: 'send',
        receipt: {
          conversation_id: acceptance.conversationId,
          user_message_id: firstIncomingEventId(acceptance),
          turn_id: acceptance.turnId,
          run_id: acceptance.runId,
          execution_id: acceptance.executionId,
          agent_id: acceptance.agentId,
          accepted_at: acceptance.acceptedAt,
        },
      };
    },

    async projects(request) {
      return controlProjects(ports.projects, request);
    },

    async models(_request: ConversationControlModelsRequest) {
      const models = ports.models.list();
      return {
        schema_version: CONVERSATION_CONTROL_SCHEMA_VERSION,
        ok: true,
        command: 'models',
        chat: [...models.chat],
        image_generation: [...models.imageGeneration],
      };
    },

    async list(request: ConversationControlListRequest) {
      const result = await ports.history.list({
        limit: request.limit,
        cursor: request.cursor,
        search: request.search,
        projectId: request.project_id,
      });
      return {
        schema_version: CONVERSATION_CONTROL_SCHEMA_VERSION,
        ok: true,
        command: 'list',
        conversations: [...result.conversations],
        next_cursor: result.next_cursor,
        has_more: result.has_more,
      };
    },

    async messages(request: ConversationControlMessagesRequest) {
      const window =
        request.window === 'tail'
          ? await ports.history.readTail(request.conversation_id, request.limit)
          : request.window === 'before'
            ? await ports.history.readBefore(request.conversation_id, request.cursor, request.limit)
            : await ports.history.readAfter(request.conversation_id, request.cursor, request.limit);
      return projectMessages(request, window);
    },

    status(request: ConversationControlStatusRequest) {
      return projectStatusResponse(ports, request);
    },

    async resume(request: ConversationControlResumeRequest) {
      const runs = await ports.runs.findByConversation(request.conversation_id);
      const target = selectRunResumeTarget(request, runs);
      const run = target.run;
      const acceptance = await ports.flow.resume(run.runId, {
        conversation_id: request.conversation_id,
        expected_execution_id: request.expected_execution_id,
        expected_updated_at: request.expected_updated_at,
      }).catch((error: unknown) => {
        if (error instanceof RunRuntimeCompatibilityError) {
          throw new ConversationControlError('capability_unavailable', error.message);
        }
        throw error;
      });
      if (
        acceptance.conversationId !== request.conversation_id
        || acceptance.runId !== run.runId
        || acceptance.turnId !== target.turnId
      ) {
        throw new ConversationControlError(
          'internal_error',
          `Host resumed a different execution identity for run ${run.runId}`
        );
      }
      return {
        schema_version: CONVERSATION_CONTROL_SCHEMA_VERSION,
        ok: true,
        command: 'resume',
        receipt: {
          conversation_id: acceptance.conversationId,
          turn_id: acceptance.turnId,
          run_id: acceptance.runId,
          execution_id: acceptance.executionId,
          agent_id: acceptance.agentId,
          accepted_at: acceptance.acceptedAt,
        },
      };
    },

    async respond(request: ConversationControlRespondRequest) {
      const runs = await ports.runs.findByConversation(request.conversation_id);
      const run = selectStatusRun(request.conversation_id, runs);
      if (!run || run.status !== 'awaiting_user') {
        throw new ConversationControlError(
          'no_active_run',
          `Conversation ${request.conversation_id} is not awaiting user input`
        );
      }
      const interaction = readPendingInteraction(
        run,
        await readInteractionWindow(ports, request.conversation_id)
      );
      if (interaction.interactionId !== request.expected_interaction_id) {
        throw new ConversationControlError(
          'interaction_mismatch',
          `Expected interaction ${request.expected_interaction_id} is no longer pending`
        );
      }
      const projectId = await resolveConversationProjectId(ports, request);
      const acceptance = await ports.flow.respond(
        projectInteractionResponse(
          { ...request, project_id: projectId },
          run,
          interaction,
          ports.now()
        )
      );
      return {
        schema_version: CONVERSATION_CONTROL_SCHEMA_VERSION,
        ok: true,
        command: 'respond',
        receipt: {
          conversation_id: acceptance.conversationId,
          interaction_id: interaction.interactionId,
          turn_id: acceptance.turnId,
          run_id: acceptance.runId,
          execution_id: acceptance.executionId,
          agent_id: acceptance.agentId,
          accepted_at: acceptance.acceptedAt,
        },
      };
    },

    async stop(request: ConversationControlStopRequest) {
      const before = await ports.runs.findByConversation(request.conversation_id);
      const target = selectStopRun(request.conversation_id, before, request.expected_run_id);
      // 即使 registry 已写 cancelled，也必须等待 Flow completion；状态不是收尾屏障。
      const settlement = await ports.flow.stop(
        target.runId,
        request.conversation_id,
        request.reason
      );
      const after = await ports.runs.findByConversation(request.conversation_id);
      const terminal = after.find(run => run.runId === settlement.run_id);
      if (
        !terminal ||
        (terminal.status !== 'completed' &&
          terminal.status !== 'failed' &&
          terminal.status !== 'cancelled')
      ) {
        throw new ConversationControlError(
          'internal_error',
          `Run ${settlement.run_id} did not expose its terminal settlement`
        );
      }
      return {
        schema_version: CONVERSATION_CONTROL_SCHEMA_VERSION,
        ok: true,
        command: 'stop',
        conversation_id: request.conversation_id,
        run_id: terminal.runId,
        requested_reason: request.reason,
        outcome: terminal.status,
        completed_at: terminal.updatedAt,
      };
    },

    async result(request: ConversationControlResultRequest) {
      const run = selectLatestTerminalRun(
        request.conversation_id,
        await ports.runs.findByConversation(request.conversation_id),
        request.run_id
      );
      const common = {
        schema_version: CONVERSATION_CONTROL_SCHEMA_VERSION,
        ok: true as const,
        command: 'result' as const,
        conversation_id: request.conversation_id,
        run_id: run.runId,
        outcome: run.status,
        completed_at: run.updatedAt,
      };
      if (run.status !== 'completed') {
        return { ...common, result_status: 'unavailable', reason: 'run_not_completed' };
      }
      const finalAnswer = await ports.history.readRunFinalAnswer(
        request.conversation_id,
        run.runId
      );
      if (finalAnswer.status === 'preparing') {
        return { ...common, result_status: 'unavailable', reason: 'projection_preparing' };
      }
      if (!finalAnswer.message) {
        return { ...common, result_status: 'unavailable', reason: 'final_answer_missing' };
      }
      return { ...common, result_status: 'available', message: finalAnswer.message };
    },

    async audit(request) {
      if (!ports.auditControl.available) {
        throw new ConversationControlError(
          'capability_unavailable',
          '生产环境不提供审计'
        );
      }
      const audit = await ports.audit.export({
        conversationId: request.conversation_id,
        runId: request.run_id,
      });
      if (!audit) {
        throw new ConversationControlError(
          'run_not_found',
          `Run ${request.run_id} does not belong to conversation ${request.conversation_id}`
        );
      }
      return projectExecutionAuditResponse({
        conversationId: request.conversation_id,
        requestedRunId: request.run_id,
        audit,
      });
    },

    async tools(request) {
      if (request.action === 'web_access') {
        if (request.enabled !== undefined) toolAccess.setWebEnabled(request.enabled);
        return {
          schema_version: CONVERSATION_CONTROL_SCHEMA_VERSION,
          ok: true,
          command: 'tools',
          action: 'web_access',
          enabled: toolAccess.isWebEnabled(),
        };
      }
      if (request.action === 'list') {
        const tools = ports.tools.describe(selectCliTools(toolAccess.isWebEnabled()));
        return {
          schema_version: CONVERSATION_CONTROL_SCHEMA_VERSION,
          ok: true,
          command: 'tools',
          action: 'list',
          tools: tools.map(({ name, description }) => ({ name, description })),
        };
      }
      if (request.action === 'read_attachment') {
        return readToolMessageAttachment(ports, request);
      }
      if (request.action === 'describe') {
        assertCliToolAvailable(request.tool_name, toolAccess.isWebEnabled());
        const tool = ports.tools.describe([request.tool_name])[0];
        if (!tool) {
          throw new ConversationControlError(
            'internal_error',
            `CLI tool ${request.tool_name} is not registered`
          );
        }
        return {
          schema_version: CONVERSATION_CONTROL_SCHEMA_VERSION,
          ok: true,
          command: 'tools',
          action: 'describe',
          tool,
        };
      }

      const projectId = await resolveConversationProjectId(ports, request);
      if (!projectId) {
        throw new ConversationControlError(
          'invalid_request',
          'CLI tool call requires a project or a conversation bound to a Workspace project'
        );
      }
      // 只给项目时续用同一执行者在该项目最近一段未超时、空闲的 CLI 会话；显式会话或 new_session 不走续用。
      const reusedConversationId = request.conversation_id || request.new_session
        ? undefined
        : await findReusableCliToolSession(ports, projectId, request.executor_name);
      const conversationId = request.conversation_id
        ?? reusedConversationId
        ?? ports.createConversationId();
      const existingRuns = await ports.runs.findByConversation(conversationId);
      if (existingRuns.some(blocksForegroundAdmission)) {
        throw new ConversationControlError(
          'conversation_busy',
          `Conversation ${conversationId} already has an active foreground run`,
          true
        );
      }
      // 查询期间可能关闭 Web，先按当前开关预检，避免给已禁用的调用创建会话。
      const webEnabled = toolAccess.isWebEnabled();
      assertCliToolCallAllowed(request, webEnabled);
      // 参数错误属于命令准入，不能进入 run 后变成工具执行失败。
      const argumentsValidation = ports.tools.validateArguments(request.tool_name, request.args);
      if (!argumentsValidation.success) {
        throw new ConversationControlError('invalid_request',
          argumentsValidation.error ?? `Invalid arguments for CLI tool ${request.tool_name}`);
      }
      if (request.tool_name === 'tool_output_read' && !webEnabled) {
        // 缺失、损坏或归属不符都无法确认来源，统一拒绝，避免把本机路径或其他实例信息带回 CLI。
        const source = await ports.readToolOutputSourceName({
          context: { conversationId },
          blobId: parseToolOutputBlobId(request.args.blob_id),
        }).catch(() => null);
        assertOfflineCliToolOutputAllowed(source);
      }
      // 新建的 CLI 会话在运行前带上入口标记与标题，后续调用才能找到并续用它。
      if (!request.conversation_id && !reusedConversationId) {
        await ports.history.materializeCliToolSession({
          conversationId,
          projectId,
          title: formatCliToolSessionTitle(ports.now(), request.executor_name),
        });
        // 落盘期间其他 CLI 可能关闭 Web，提交 Flow 前只复核会变化的工具可用性。
        assertCliToolAvailable(request.tool_name, toolAccess.isWebEnabled());
      }
      const acceptance = await ports.flow.start(
        buildToolRequest({
          request,
          conversationId,
          projectId,
          timestamp: ports.now(),
        })
      );
      // 插件或受限 Core 命令的产物写在会话目录；外部调用方要直接读导出文件，回执里给出本机路径。
      const conversationDirectory = (
        request.tool_name === CONVERSATION_CONTROL_PLUGIN_CLI_TOOL_NAME
        || request.tool_name === CONVERSATION_CONTROL_CORE_CLI_TOOL_NAME
      )
        ? await ports.conversationDirectories.resolveLocalPath(acceptance.conversationId)
        : undefined;
      return {
        schema_version: CONVERSATION_CONTROL_SCHEMA_VERSION,
        ok: true,
        command: 'tools',
        action: 'call',
        tool_name: request.tool_name,
        conversation_reused: reusedConversationId !== undefined,
        ...(conversationDirectory ? { conversation_directory: conversationDirectory } : {}),
        receipt: {
          conversation_id: acceptance.conversationId,
          user_message_id: firstIncomingEventId(acceptance),
          turn_id: acceptance.turnId,
          run_id: acceptance.runId,
          execution_id: acceptance.executionId,
          agent_id: acceptance.agentId,
          accepted_at: acceptance.acceptedAt,
        },
      };
    },
  };
  return useCase;
}

import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import express from 'express';
import { createConversationControlBridgeRouter } from '../../../adapters/conversation-control-bridge/conversationControlBridge.router';
import { createLinnyaAuditRuntime } from 'src/domains/audit';
import { ProjectNotFoundError } from 'src/domains/projects';
import { createCommandApprovalHost } from 'src/app-hosts/linnya/adapters/commands/approval-host';
import { parseCommandApprovalRequest, CommandApprovalReplySubmissionV1Schema } from '@app/schemas/commands';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import {
  ConversationSelectedAgentIdSchema,
  ConversationControlSendRequestSchema,
  ConversationUiMessageSchema,
  type ConversationControlCommandsRequest,
  type ConversationHistoryListItem,
  type ConversationInteractionResponseRequest,
  type ConversationNextRequest,
  type ConversationUiMessage,
} from '@app/schemas';
import {
  conversationBusyError,
  createConversationControlUseCase,
  type ConversationControlExecutionProgressSnapshot,
  type ConversationControlFlowAcceptance,
  type ConversationControlRunRecord,
  type ConversationControlUseCasePorts,
  type ExternalCommandApprovalPolicy,
} from '..';
import type { ExecutionAuditExport } from '../../execution-audit-export';
import { LinnyaCommandTool } from 'src/tools/commands/linnya_command';
import { ReadFileTool } from 'src/tools/workspace/read_file/ReadFileTool';
import { resetWorkspaceRootToDefault, setWorkspaceRoot } from 'src/shared/utils/pathManager';
import {
  readToolOutputSourceNameByContext, saveToolOutputTextBlob, ToolOutputReadTool,
} from 'src/tools/tool_output';
import { externalSenderRunMetadata } from 'src/app-hosts/linnya/adapters/flow/functions/externalSenderRunMetadata';

function shellApproval(runId = 'run-child', serial = 1) {
  const identity = {
    conversation_id: 'conversation-1', agent_run_id: runId, origin_tool_call_id: `shell-${serial}`,
    command_execution_id: `command_execution_018f47a8-7f3c-4cc7-8b8c-aea6ce8f4d2${serial}`,
    owner_generation_id: 'command_owner_018f47a8-7f3c-4cc7-8b8c-aea6ce8f4d21', created_at_ms: 100,
  };
  return parseCommandApprovalRequest({
    protocol_version: 1, kind: 'command_approval_request',
    approval_request_id: `command_approval_018f47a8-7f3c-4cc7-8b8c-aea6ce8f4d2${serial}`,
    proposal: {
      protocol_version: 1, kind: 'shell_command_proposal', identity, command: 'rm scratch.txt', cwd: '/tmp/example',
      permission: { protocol_version: 1, kind: 'command_permission_snapshot', identity,
        base_level: 'standard', effective_level: 'standard', grant_source: 'global_setting', internal_data_access: 'allowed' },
    },
    reasons: [{ type: 'fixed_risk_rule', rule_id: 'macos.delete.rm', category: 'delete' }],
    available_choices: ['allow_once', 'deny'], requested_at_ms: 101,
  });
}

describe('command approval control uses the original pending owner', () => {
  it('默认只有用户能批：外部提交允许被明确拒绝且请求仍待处理，桌面端照常批准；外部拒绝可带理由；开关打开后立即生效', async () => {
    const test = fixture([run('running')]);
    const scope = { schema_version: 1 as const, command: 'command_approvals' as const,
      conversation_id: 'conversation-1', run_id: 'run-1' };
    const list = { ...scope, action: 'list' as const };
    const first = shellApproval('run-1', 1);
    const firstResponse = test.commandApprovals.request({ request: first });
    const page = test.commandApprovals.openRendererPage(7);
    if (!page) throw new Error('fixture renderer unavailable');

    // 待审批照实列出（含“允许一次”），另外说明这位调用方不能代批、为什么、该请用户做什么。
    const listed = await test.useCase.execute(list);
    expect(listed).toMatchObject({
      pending: [{ approval_request_id: first.approval_request_id, available_choices: ['allow_once', 'deny'] }],
      external_approval: { permitted: false },
    });
    const explanation = 'external_approval' in listed && !listed.external_approval.permitted
      ? listed.external_approval.message : '';
    expect(explanation).toContain('the user has not turned on');
    expect(explanation).toContain('approve this command in the Linnya desktop app');
    expect(explanation).toContain('--choice deny');

    for (const choice of ['allow_once', 'allow_for_conversation'] as const) {
      await expect(test.useCase.execute({ ...scope, action: 'reply', approval_request_id: first.approval_request_id, choice }))
        .rejects.toMatchObject({ code: 'approval_requires_user', message: explanation, retryable: false });
    }
    // 被拒的“允许”不结算、不占用请求：它仍在等人，桌面端的批准照常被接纳。
    await expect(test.useCase.execute(list)).resolves.toMatchObject({ pending: [{ status: 'awaiting_reply' }] });
    expect(test.commandApprovals.submitRendererReply({ ownerId: 7, submission: CommandApprovalReplySubmissionV1Schema.parse({
      protocol_version: 1, kind: 'command_approval_reply_submission', page_ticket: page.page_ticket,
      approval_request_id: first.approval_request_id, choice: 'allow_once',
    }) })).toMatchObject({ status: 'accepted' });
    await expect(firstResponse).resolves.toMatchObject({ status: 'replied', reply: { choice: 'allow_once' } });

    // 外部拒绝照常接纳，理由随回复交给原命令。
    const second = shellApproval('run-1', 2);
    const secondResponse = test.commandApprovals.request({ request: second });
    await expect(test.useCase.execute({ ...scope, action: 'reply', approval_request_id: second.approval_request_id,
      choice: 'deny', deny_reason: 'do not delete; move it to scratch/' })).resolves.toMatchObject({ status: 'accepted' });
    await expect(secondResponse).resolves.toMatchObject({
      status: 'replied', reply: { choice: 'deny', deny_reason: 'do not delete; move it to scratch/' },
    });

    // 无界面运行时的说明指向它自己的终端和启动参数，而不是桌面端设置。
    test.externalApproval.policy = { permitted: false, host: 'cli_runtime' };
    await expect(test.useCase.execute(list)).resolves.toMatchObject({
      external_approval: { permitted: false, message: expect.stringContaining('--allow-external-approval') },
    });

    // 用户打开开关后不需要重启：下一次查询与回复按新值走，行为回到放开时的样子。
    test.externalApproval.policy = { permitted: true };
    const third = shellApproval('run-1', 3);
    const thirdResponse = test.commandApprovals.request({ request: third });
    await expect(test.useCase.execute(list)).resolves.toMatchObject({ external_approval: { permitted: true } });
    await expect(test.useCase.execute({ ...scope, action: 'reply', approval_request_id: third.approval_request_id,
      choice: 'allow_once' })).resolves.toMatchObject({ status: 'accepted' });
    await expect(thirdResponse).resolves.toMatchObject({ status: 'replied', reply: { choice: 'allow_once' } });
    test.commandApprovals.endOwner();
  });

  it('status 保留 running，root 列出子孙审批；CLI只接纳实际run，Renderer竞争不重复结算', async () => {
    const test = fixture([
      run('running'),
      run('running', { runId: 'run-child', parentRunId: 'run-1' }),
      run('running', { runId: 'run-other', parentRunId: 'another-root' }),
    ], { externalApproval: { permitted: true } });
    const request = shellApproval();
    const response = test.commandApprovals.request({ request });
    const page = test.commandApprovals.openRendererPage(7);
    if (!page) throw new Error('fixture renderer unavailable');
    const status = await test.useCase.status({ schema_version: 1, command: 'status', conversation_id: 'conversation-1' });
    expect(status.run).toMatchObject({ status: 'running', run_id: 'run-1', command_approvals: [{
      approval_request_id: request.approval_request_id, agent_run_id: 'run-child', origin_tool_call_id: 'shell-1',
    }] });
    const list = { schema_version: 1 as const, command: 'command_approvals' as const, action: 'list' as const,
      conversation_id: 'conversation-1', run_id: 'run-1' };
    await expect(test.useCase.execute(list)).resolves.toMatchObject({ pending: [{ agent_run_id: 'run-child' }] });
    await expect(test.useCase.execute({ ...list, run_id: 'run-other' })).resolves.toMatchObject({ pending: [] });
    const reply = { ...list, action: 'reply' as const, approval_request_id: request.approval_request_id, choice: 'allow_once' as const };
    await expect(test.useCase.execute(reply)).resolves.toMatchObject({ status: 'stale' });
    await expect(test.useCase.execute({ ...reply, run_id: 'run-child', choice: 'allow_for_conversation' })).resolves.toMatchObject({ status: 'stale' });
    await expect(test.useCase.execute({ ...reply, run_id: 'run-child' })).resolves.toMatchObject({ status: 'accepted' });
    await expect(response).resolves.toMatchObject({ status: 'replied', reply: { choice: 'allow_once' } });
    await expect(test.useCase.execute({ ...reply, run_id: 'run-child' })).resolves.toMatchObject({ status: 'stale' });
    expect(test.commandApprovals.submitRendererReply({ ownerId: 7, submission: CommandApprovalReplySubmissionV1Schema.parse({
      protocol_version: 1, kind: 'command_approval_reply_submission', page_ticket: page.page_ticket,
      approval_request_id: request.approval_request_id, choice: 'deny',
    }) })).toMatchObject({ status: 'stale' });
    expect(test.startRequests).toEqual([]);
    expect(test.responseRequests).toEqual([]);
    expect(test.resumeRequests).toEqual([]);
    test.commandApprovals.endOwner();
  });

  it('跨会话身份被拒；取消或入口关闭不会被迟到回复重新放行', async () => {
    const test = fixture([run('running')]);
    const request = shellApproval('run-1');
    const abort = new AbortController();
    const response = test.commandApprovals.request({ request, abortSignal: abort.signal });
    const reply = { schema_version: 1 as const, command: 'command_approvals' as const, action: 'reply' as const,
      conversation_id: 'conversation-1', run_id: 'run-1', approval_request_id: request.approval_request_id, choice: 'deny' as const };
    await expect(test.useCase.execute({ ...reply, conversation_id: 'another-conversation' })).rejects.toMatchObject({ code: 'run_not_found' });
    abort.abort();
    await expect(response).resolves.toMatchObject({ status: 'invalidated', reason: 'run_cancelled' });
    await expect(test.useCase.execute(reply)).resolves.toMatchObject({ status: 'stale' });
    test.commandApprovals.setControlEndpointAvailable(false);
    await expect(test.useCase.execute(reply)).rejects.toMatchObject({ code: 'capability_unavailable' });
    test.commandApprovals.endOwner();
  });
});

function accepted(
  conversationId: string,
  executionId = 'execution-1',
  incomingEventId = 'message-1'
): ConversationControlFlowAcceptance {
  return {
    conversationId,
    incomingEventIds: [incomingEventId],
    turnId: 'turn-1',
    runId: 'run-1',
    executionId,
    agentId: 'plugin_agent_fixture',
    acceptedAt: 120,
  };
}

function run(
  status: ConversationControlRunRecord['status'],
  overrides: Partial<ConversationControlRunRecord> = {}
): ConversationControlRunRecord {
  return {
    runId: 'run-1',
    conversationId: 'conversation-1',
    agentSpecId: 'plugin_agent_fixture',
    status,
    startedAt: 100,
    updatedAt: 110,
    metadata: {
      lane: 'foreground',
      turnId: 'turn-1',
      executionId: 'execution-1',
    },
    ...overrides,
  };
}

function activeInteractionMessage() {
  return ConversationUiMessageSchema.parse({
    message_id: 'tool-message-1',
    conversation_id: 'conversation-1',
    turn_id: 'turn-1',
    sort_seq: 2,
    timestamp: 109,
    content: '请确认演示文稿计划',
    merge_key: 'tool:run-1:tool-call-1',
    presentation: null,
    run_id: 'run-1',
    role: 'assistant',
    message_type: 'tool_calls',
    payload: {
      tool_call_id: 'tool-call-1',
      tool_name: 'ppt_plan',
      status: 'loading',
      phase: 'update',
      data: { title: '三页计划' },
      interaction: {
        status: 'active',
        interactionId: 'interaction-1',
        runId: 'run-1',
        checkpointRevision: 3,
        resumeToken: 'renderer-projection-token',
      },
      started_at: 105,
    },
  });
}

function finalAnswerMessage(): Extract<ConversationUiMessage, { message_type: 'final_answer' }> {
  const message = ConversationUiMessageSchema.parse({
    message_id: 'answer-1',
    conversation_id: 'conversation-1',
    turn_id: 'turn-1',
    sort_seq: 3,
    timestamp: 130,
    content: '演示文稿已生成。',
    merge_key: null,
    presentation: 'message',
    run_id: 'run-1',
    role: 'assistant',
    message_type: 'final_answer',
    payload: {
      answer_id: 'answer-segment-1',
      is_complete: true,
      completion_reason: 'terminal',
      first_token_at: 125,
    },
  });
  if (message.message_type !== 'final_answer') {
    throw new Error('fixture must produce a final_answer');
  }
  return message;
}

function contextCompactionAuditFixture(): ExecutionAuditExport['contextCompaction'] {
  const completed = {
    kind: 'context_compaction' as const,
    runId: 'run-1',
    emittedAt: 118,
    durationMs: 900,
    modelId: 'model-a',
    compactionIndex: 1,
    maxCompactionsPerRun: 12,
    generationAttempted: true,
    triggerRatio: 0.8,
    targetRatio: 0.5,
    beforeTokens: 8_500,
    inputBudgetTokens: 10_000,
    compactionInputTokens: 6_000,
    afterTokens: 4_800,
    replacedMessageCount: 20,
    replacedToolGroupCount: 5,
    keptToolGroupCount: 2,
    summaryOutputTokens: 600,
    compressionRatio: 0.1,
    usage: {
      inputTokens: 6_100,
      outputTokens: 580,
      cacheReadTokens: 5_500,
      confidence: 'actual' as const,
    },
    outcome: 'completed' as const,
    forcedPhaseRecovery: false,
  };
  const preflightRefusal = {
    kind: 'context_compaction' as const,
    runId: 'run-1',
    emittedAt: 119,
    durationMs: 0,
    modelId: 'model-a',
    compactionIndex: 2,
    maxCompactionsPerRun: 12,
    generationAttempted: false,
    triggerRatio: 0.8,
    targetRatio: 0.5,
    beforeTokens: 10_100,
    inputBudgetTokens: 10_000,
    replacedMessageCount: 0,
    replacedToolGroupCount: 0,
    keptToolGroupCount: 2,
    outcome: 'insufficient' as const,
    forcedPhaseRecovery: false,
    failureReason: 'CONTEXT_COMPACTION_NO_REPLACEABLE_RANGE',
  };

  return {
    observations: 2,
    attempts: 1,
    completed: 1,
    failed: 0,
    insufficient: 1,
    aborted: 0,
    skipped: 0,
    durationMs: 900,
    compactionInputTokensReported: 6_000,
    summaryOutputTokensReported: 600,
    releasedTokensReported: 3_700,
    providerActualCalls: 1,
    estimateCalls: 0,
    missingUsageCalls: 0,
    actualTokens: {
      inputTokens: 6_100,
      outputTokens: 580,
      cacheReadTokensReported: 5_500,
    },
    byRun: [
      {
        runId: 'run-1',
        observations: 2,
        attempts: 1,
        completed: 1,
        failed: 0,
        insufficient: 1,
        aborted: 0,
        skipped: 0,
        durationMs: 900,
        maxCompactionsPerRun: 12,
        compactionInputTokensReported: 6_000,
        summaryOutputTokensReported: 600,
        releasedTokensReported: 3_700,
        providerActualCalls: 1,
        estimateCalls: 0,
        missingUsageCalls: 0,
        actualTokens: {
          inputTokens: 6_100,
          outputTokens: 580,
          cacheReadTokensReported: 5_500,
        },
        events: [completed, preflightRefusal],
      },
    ],
  };
}

const readFileTool = new ReadFileTool();
const toolOutputRead = new ToolOutputReadTool();
const linnyaCommand = new LinnyaCommandTool();

function fixture(
  initialRuns: ConversationControlRunRecord[] = [],
  options: {
    pendingExecution?: Promise<void>;
    auditAllowed?: boolean;
    tailMessages?: ReturnType<typeof activeInteractionMessage>[];
    attachmentImages?: ConversationControlUseCasePorts['attachmentImages'];
    /** 依次分配的新会话 ID；用完后回到 conversation-1。 */
    conversationIds?: readonly string[];
    /** 只用外部 Agent 的安装：没有登录也没有配置任何聊天模型。 */
    noChatModels?: boolean;
    /** 外部命令行能否代批；缺省与产品默认一致（桌面端、开关关闭）。 */
    externalApproval?: ExternalCommandApprovalPolicy;
    /** 命令运行前的核对；缺省是能运行、不读本机文件。 */
    checkCommand?: ConversationControlUseCasePorts['commands']['check'];
  } = {}
) {
  const externalApproval: { policy: ExternalCommandApprovalPolicy } = {
    policy: options.externalApproval ?? { permitted: false, host: 'desktop' },
  };
  const commandApprovals = createCommandApprovalHost();
  commandApprovals.setControlEndpointAvailable(true);
  let runs = [...initialRuns];
  let executionProgress: ConversationControlExecutionProgressSnapshot | null = null;
  let latestExecutionSteps: number | undefined;
  let latestExecutionStepsError: Error | undefined;
  const startRequests: ConversationNextRequest[] = [];
  const responseRequests: ConversationInteractionResponseRequest[] = [];
  const resumeRequests: Array<{
    readonly runId: string;
    readonly expectedExecutionId: string;
    readonly expectedUpdatedAt: number;
  }> = [];
  const selectedAgentWrites: string[] = [];
  const stopRequests: string[] = [];
  let finalAnswer: ReturnType<typeof finalAnswerMessage> | null = finalAnswerMessage();
  const project = { id: 'project-1', name: 'Slides', description: null, icon: null,
    system_role: null, can_delete: true, created_at: 1, updated_at: 1, deleted_at: null };
  let conversationProjectId: string | null | undefined = project.id;
  let clock = 115;
  let nextConversationIndex = 0;
  let takenAtStart: string | undefined;
  const cliSessions: ConversationHistoryListItem[] = [];
  const cliSessionWrites: Array<{ conversationId: string; projectId: string; title: string }> = [];
  const sendConversationWrites: Array<{ conversationId: string; projectId: string; title: string }> = [];

  const ports: ConversationControlUseCasePorts = {
    ...(options.attachmentImages ? { attachmentImages: options.attachmentImages } : {}),
    commandApprovals,
    externalCommandApproval: { read: () => externalApproval.policy },
    flow: {
      pendingExecution: () => options.pendingExecution,
      async start(request) {
        if (takenAtStart && request.conversation_id === takenAtStart) throw conversationBusyError(takenAtStart);
        startRequests.push(request);
        runs = [run('pending')];
        return accepted(request.conversation_id ?? 'missing');
      },
      async respond(request) {
        responseRequests.push(request);
        runs = [
          run('running', {
            metadata: {
              lane: 'foreground',
              turnId: 'turn-1',
              executionId: 'execution-2',
            },
          }),
        ];
        return accepted(request.conversation_id, 'execution-2', 'tool-output-1');
      },
      async resume(runId, request) {
        resumeRequests.push({
          runId,
          expectedExecutionId: request.expected_execution_id,
          expectedUpdatedAt: request.expected_updated_at,
        });
        runs = runs.map(candidate => candidate.runId === runId
          ? {
              ...candidate,
              status: 'running',
              pausedAt: undefined,
              pauseReason: undefined,
              updatedAt: 150,
              metadata: { ...candidate.metadata, executionId: 'execution-2' },
            }
          : candidate);
        return accepted(request.conversation_id, 'execution-2');
      },
      async stop(runId) {
        stopRequests.push(runId);
        const current = runs.find(run => run.runId === runId);
        if (!current) throw new Error('Missing selected run');
        const terminal = ['cancelled', 'failed', 'completed'].includes(current.status);
        runs = runs.map(run => run.runId === runId && !terminal ? { ...run, status: 'cancelled', updatedAt: 140 } : run);
        if (current.status === 'completed' || current.status === 'failed' || current.status === 'cancelled') {
          return { success: true, run_id: runId, outcome: 'already_terminal', terminal_status: current.status };
        }
        return { success: true, run_id: runId, outcome: 'cancelled', terminal_status: 'cancelled' };
      },
    },
    runs: {
      async findByConversation(conversationId) {
        return runs.filter(item => item.conversationId === conversationId);
      },
    },
    executionProgress: {
      async read() {
        return executionProgress;
      },
      async readLatestExecutionSteps() {
        if (latestExecutionStepsError) throw latestExecutionStepsError;
        return latestExecutionSteps;
      },
    },
    projects: {
      list: () => [project],
      get: projectId => {
        if (projectId !== project.id) throw new ProjectNotFoundError(projectId);
        return project;
      },
      create: () => { throw new Error('Project creation is covered by project CLI integration'); },
      update: () => { throw new Error('Project updates are covered by project CLI integration'); },
      deleteEmpty: () => { throw new Error('Project deletion is covered by project CLI integration'); },
    },
    models: {
      list() {
        return {
          chat: options.noChatModels ? [] : [
            {
              model_config_id: 'chat-model',
              model_name: 'chat-model-upstream',
              display_name: 'Chat Model',
              catalog_source: 'account',
              available: true,
              input_support: { user_image: true, tool_result_image: false },
            },
          ],
          imageGeneration: [
            {
              model_config_id: 'chatgpt-subscription-gpt-image-2',
              model_name: 'gpt-image-2',
              display_name: 'GPT Image 2',
              catalog_source: 'account',
              available: true,
            },
          ],
        };
      },
      evaluate(modelId, capability) {
        if (!options.noChatModels && modelId === 'chat-model') {
          return capability === 'chat'
            ? { available: true }
            : { available: false, reason: 'capability_missing' };
        }
        if (modelId === 'chatgpt-subscription-gpt-image-2') {
          return capability === 'image_generation'
            ? { available: true }
            : { available: false, reason: 'capability_missing' };
        }
        return undefined;
      },
    },
    history: {
      async list(query) {
        return {
          conversations: cliSessions.filter(item => !query.projectId || item.project_id === query.projectId),
          has_more: false,
        };
      },
      async materializeCliToolSession(input) {
        cliSessionWrites.push({ ...input });
        cliSessions.push({
          conversation_id: input.conversationId,
          title: input.title,
          created_at: clock,
          last_event_at: clock,
          event_count: 0,
          user_message_count: 0,
          project_id: input.projectId,
          is_pinned: false,
          selected_agent_id: null,
          origin: 'linnya_cli',
        });
      },
      async materializeCliSendConversation(input) {
        sendConversationWrites.push({ ...input });
      },
      async readTail(conversationId) {
        return {
          status: 'ready',
          conversation_id: conversationId,
          messages: options.tailMessages ?? [activeInteractionMessage()],
          has_more_before: false,
          has_more_after: false,
          revision: 1,
        };
      },
      async readBefore(conversationId) {
        return {
          status: 'ready',
          conversation_id: conversationId,
          messages: [],
          has_more_before: false,
          has_more_after: true,
          revision: 1,
        };
      },
      async readAfter(conversationId) {
        return {
          status: 'ready',
          conversation_id: conversationId,
          messages: [],
          has_more_before: true,
          has_more_after: false,
          revision: 1,
        };
      },
      async readRunFinalAnswer(conversationId) {
        return { status: 'ready', conversation_id: conversationId, message: finalAnswer };
      },
      async readConversationProjectId() {
        return conversationProjectId;
      },
      async readSelectedAgent() {
        return ConversationSelectedAgentIdSchema.parse('slides_agent');
      },
      async updateSelectedAgent(_conversationId, selectedAgentId) {
        selectedAgentWrites.push(selectedAgentId);
        return true;
      },
    },
    readToolOutputSourceName: readToolOutputSourceNameByContext,
    commands: { check: options.checkCommand ?? (() => ({ status: 'runnable', inputFiles: [] })) },
    tools: {
      describe(toolNames) {
        return toolNames.map(name => ({
          name,
          description: `${name} description`,
          parameters: { type: 'object', properties: {}, additionalProperties: false },
        }));
      },
      validateArguments(toolName, args) {
        if (toolName === 'tool_output_read') return toolOutputRead['validateArguments']({ ...args });
        if (toolName === 'linnya_command') return linnyaCommand['validateArguments']({ ...args });
        return toolName === 'read_file' ? readFileTool['validateArguments']({ ...args }) : { success: true };
      },
    },
    conversationDirectories: {
      resolveLocalPath: async conversationId => `/linnya-data/conversations/${conversationId}`,
    },
    audit: {
      async export(request) {
        if (request.runId === 'missing-run') return null;
        return {
          generatedAt: 150,
          runs: runs.map(item => ({
            runId: item.runId,
            parentRunId: item.parentRunId,
            agentSpecId: item.agentSpecId,
            status: item.status,
            startedAt: item.startedAt,
            updatedAt: item.updatedAt,
            errorCode: item.errorIfAny?.errorCode,
          })),
          sourceWindow: {
            telemetryEvents: 2,
            earliestTelemetryAt: 101,
            latestTelemetryAt: 120,
            eventFacts: 0,
          },
          llm: {
            calls: 1,
            durationMs: 10,
            providerActualCalls: 1,
            estimateCalls: 0,
            missingUsageCalls: 0,
            actualTokens: { inputTokens: 20, outputTokens: 5, cacheReadTokensReported: 15 },
            byModel: [],
          },
          tools: {
            calls: 1,
            failedCalls: 0,
            durationMs: 10,
            byTool: [],
          },
          llmResponses: { byRun: [] },
          workspaceDocuments: { observations: 0, observationsWithErrors: 0,
            observationsWithWarnings: 0, visible: { error: 0, warning: 0, info: 0 },
            truncatedCount: 0, byObservation: [] },
          toolPairing: {
            complete: true,
            paired: 0,
            decisionMissing: 0,
            terminalMissing: 0,
            duplicateTerminal: 0,
            nameMismatches: 0,
            records: [],
          },
          commands: {
            executions: 0,
            terminalObservations: 0,
            nonZeroExitExecutions: 0,
            runtimeFailureExecutions: 0,
            byExecution: [],
          },
          contextCompaction: contextCompactionAuditFixture(),
          runLifecycle: { byRun: [] },
        };
      },
    },
    auditControl: createLinnyaAuditRuntime({
      level: 'off', trust: { packaged: options.auditAllowed === false },
      readRunLevel: async () => 'off', sink: { emit() {} },
    }),
    createConversationId: () => options.conversationIds?.[nextConversationIndex++] ?? 'conversation-1',
    now: () => clock,
  };

  return {
    useCase: createConversationControlUseCase(ports),
    history: ports.history,
    auditControl: ports.auditControl,
    commandApprovals,
    externalApproval,
    startRequests,
    responseRequests,
    selectedAgentWrites,
    stopRequests,
    resumeRequests,
    cliSessionWrites,
    sendConversationWrites,
    setNow(next: number) {
      clock = next;
    },
    setRuns(next: ConversationControlRunRecord[]) {
      runs = [...next];
    },
    /**
     * 把到目前为止接纳的每次调用登记成一次根运行，像真实对话流程那样把请求里的发件人冻结进运行元数据；
     * 最近一次可以仍在运行。CLI 会话的归属就是从这里读出来的。
     */
    registerStartedRuns(latestStatus: ConversationControlRunRecord['status'] = 'completed') {
      runs = startRequests.map((request, index) => run(
        index === startRequests.length - 1 ? latestStatus : 'completed',
        {
          runId: `run-${index + 1}`,
          conversationId: request.conversation_id ?? 'missing',
          startedAt: 100 + index,
          metadata: {
            lane: 'foreground',
            turnId: `turn-${index + 1}`,
            executionId: `execution-${index + 1}`,
            ...externalSenderRunMetadata(request),
          },
        },
      ));
    },
    /** 选会话时这段会话还空闲，提交运行时已被另一次调用占住。 */
    takeConversationAtStart(conversationId: string) {
      takenAtStart = conversationId;
    },
    setExecutionProgress(next: typeof executionProgress) {
      executionProgress = next;
    },
    setLatestExecutionSteps(next: number | undefined) {
      latestExecutionSteps = next;
    },
    setLatestExecutionStepsError(next: Error | undefined) {
      latestExecutionStepsError = next;
    },
    removeFinalAnswer() {
      finalAnswer = null;
    },
    setConversationProjectId(projectId: string | null | undefined) {
      conversationProjectId = projectId;
    },
  };
}

describe('conversation-control use case', () => {
  it('Web 默认关闭，开启后走原 ToolNode；关闭撤回调用权限且不影响 Workspace', async () => {
    const test = fixture();
    const base = { schema_version: 1, command: 'tools' } as const;
    const access = { ...base, action: 'web_access' } as const;
    const call = { ...base, action: 'call', conversation_id: 'conversation-1' } as const;
    await expect(test.useCase.tools(access)).resolves.toMatchObject({ enabled: false });
    for (const name of ['web_search', 'web_read', 'image_search'] as const) {
      await expect(test.useCase.tools({ ...base, action: 'describe', tool_name: name }))
        .rejects.toMatchObject({ code: 'capability_unavailable' });
      await expect(test.useCase.tools({ ...call, tool_name: name, args: {} }))
        .rejects.toMatchObject({ code: 'capability_unavailable' });
    }
    expect(test.startRequests).toHaveLength(0);
    await expect(test.useCase.tools({ ...access, enabled: true })).resolves.toMatchObject({ enabled: true });
    const list = await test.useCase.tools({ ...base, action: 'list' });
    expect(list).toMatchObject({ tools: expect.arrayContaining([
      { name: 'web_search', description: 'web_search description' },
      { name: 'web_read', description: 'web_read description' },
      { name: 'tool_output_read', description: 'tool_output_read description' },
    ]) });
    const calls = [
      { tool_name: 'web_search', args: { query: 'primary sources', deep_search: false } },
      { tool_name: 'web_read', args: { url: 'https://example.org' } },
      { tool_name: 'tool_output_read', args: { blob_id: '0123456789abcdef', offset: 0 } },
    ] as const;
    for (const entry of calls) {
      await test.useCase.tools({ ...call, ...entry });
      test.setRuns([run('completed')]);
    }
    expect(test.startRequests).toHaveLength(3);
    calls.forEach((entry, index) => expect(test.startRequests[index]).toMatchObject({
      conversation_id: 'conversation-1', project_id: 'project-1',
      options: { host_tool_call: { ...entry, completion_mode: 'yield_after_batch' } },
    }));
    await expect(test.useCase.tools({ ...call, tool_name: 'web_search', args: { query: 'x', deep_search: true } }))
      .rejects.toMatchObject({ code: 'invalid_request' });
    await expect(test.useCase.tools({ ...base, action: 'call', tool_name: 'tool_output_read', project_id: 'project-1', args: {} }))
      .rejects.toMatchObject({ code: 'invalid_request' });
    await test.useCase.tools({ ...access, enabled: false });
    await expect(test.useCase.tools({ ...call, tool_name: 'web_read', args: {} }))
      .rejects.toMatchObject({ code: 'capability_unavailable' });
    expect(test.startRequests).toHaveLength(3);
    await test.useCase.tools({ ...call, tool_name: 'read_file', args: { locator: 'workspace:/notes.md' } });
    expect(test.startRequests).toHaveLength(4);
    test.setRuns([run('completed')]);
    await test.useCase.tools({ ...access, enabled: true });
    await expect(fixture().useCase.tools(access)).resolves.toMatchObject({ enabled: false });
    // 项目归属查询尚未完成时关闭，不能用调用开始时的旧开关值接纳。
    const pending = test.useCase.tools({ ...call, tool_name: 'web_read', args: { url: 'https://example.org' } });
    await test.useCase.tools({ ...access, enabled: false });
    await expect(pending).rejects.toMatchObject({ code: 'capability_unavailable' });
    expect(test.startRequests).toHaveLength(4);
  });

  it('新会话落盘期间关闭 Web 时不提交 Flow，重新开放后不续用未启动的会话', async () => {
    const test = fixture([], { conversationIds: ['cli-a', 'cli-b'] });
    const base = { schema_version: 1, command: 'tools' } as const;
    const access = { ...base, action: 'web_access' } as const;
    const call = { ...base, action: 'call', project_id: 'project-1', tool_name: 'web_read',
      args: { url: 'https://example.org' } } as const;
    await test.useCase.tools({ ...access, enabled: true });
    const writeSession = test.history.materializeCliToolSession;
    // 把关闭精确放在 history 已写入、调用方仍在等待返回的时点。
    vi.spyOn(test.history, 'materializeCliToolSession').mockImplementationOnce(async input => {
      await writeSession(input);
      await test.useCase.tools({ ...access, enabled: false });
    });
    await expect(test.useCase.tools(call)).rejects.toMatchObject({ code: 'capability_unavailable' });
    expect(test.cliSessionWrites).toMatchObject([{ conversationId: 'cli-a' }]);
    expect(test.startRequests).toHaveLength(0);

    await test.useCase.tools({ ...access, enabled: true });
    await expect(test.useCase.tools(call)).resolves.toMatchObject({
      conversation_reused: false, receipt: { conversation_id: 'cli-b' },
    });
    expect(test.startRequests).toMatchObject([{ conversation_id: 'cli-b' }]);
  });

  it('Web 关闭时只接纳原会话根实例的 read_file 归档，拒绝的调用不创建运行', async () => {
    const root = await fs.mkdtemp(path.join(tmpdir(), 'linnya-cli-output-'));
    setWorkspaceRoot(root);
    onTestFinished(async () => {
      resetWorkspaceRootToDefault();
      await fs.rm(root, { recursive: true, force: true });
    });
    const test = fixture();
    const context = { conversationId: 'conversation-1' };
    const base = { schema_version: 1, command: 'tools', tool_name: 'tool_output_read' } as const;
    const call = { ...base, action: 'call', conversation_id: context.conversationId } as const;
    const read = (blobId: string) => test.useCase.tools({ ...call, args: { blob_id: blobId, offset: 1 } });
    const text = 'same archived text';
    const local = await saveToolOutputTextBlob({ context, toolName: 'read_file', text });
    const web = await saveToolOutputTextBlob({ context, toolName: 'web_read', text });
    const other = await saveToolOutputTextBlob({ context, toolName: 'grep', text });
    await expect(test.useCase.tools({ ...base, action: 'describe' })).resolves.toMatchObject({
      tool: { name: 'tool_output_read' },
    });
    await expect(test.useCase.tools({ ...base, action: 'call', project_id: 'project-1', args: { blob_id: local.blobId } }))
      .rejects.toMatchObject({ code: 'invalid_request' });
    await expect(test.useCase.tools({ ...call, args: { blob_id: web.blobId, tool_name: 'read_file' } }))
      .rejects.toMatchObject({ code: 'invalid_request' });
    const denied = { code: 'capability_unavailable', message: expect.stringContaining('read_file') };
    for (const id of [web.blobId, other.blobId, '0000000000000000']) {
      await expect(read(id)).rejects.toMatchObject(denied);
    }

    // 即使把完整归档放进可见目录，清单里的会话与实例也必须匹配。
    for (const foreign of [{ conversationId: 'conversation-2' }, { ...context, research: { instanceId: 'child' } }]) {
      const saved = await saveToolOutputTextBlob({ context: foreign, toolName: 'read_file', text });
      const target = path.join(path.dirname(local.filePath), '..', saved.blobId);
      await fs.cp(path.dirname(saved.filePath), target, { recursive: true });
      await expect(read(saved.blobId)).rejects.toMatchObject(denied);
    }
    // 工具名也受 blob ID 约束，不能只读 JSON 字段决定准入。
    const original = await fs.readFile(web.filePath, 'utf8');
    await fs.writeFile(web.filePath, original.replace('web_read', 'read_file'));
    await expect(read(web.blobId)).rejects.toMatchObject(denied);
    await fs.writeFile(web.filePath, original);
    expect(test.startRequests).toHaveLength(0);
    expect(test.cliSessionWrites).toHaveLength(0);

    await read(local.blobId);
    expect(test.startRequests[0]?.options?.host_tool_call).toEqual({
      tool_name: 'tool_output_read', args: { blob_id: local.blobId, offset: 1 }, completion_mode: 'yield_after_batch',
    });
    test.setRuns([]);
    const access = { schema_version: 1, command: 'tools', action: 'web_access' } as const;
    await test.useCase.tools({ ...access, enabled: true });
    await read(web.blobId);
    test.setRuns([]);
    const pending = read(web.blobId);
    await test.useCase.tools({ ...access, enabled: false });
    await expect(pending).rejects.toMatchObject(denied);
    expect(test.startRequests).toHaveLength(2);
  });

  it('projects 通过 Project 端口返回可用于工具调用的 ID', async () => {
    expect(await fixture().useCase.execute({ schema_version: 1, command: 'projects', action: 'list' })).toEqual({
      schema_version: 1,
      ok: true,
      command: 'projects',
      action: 'list',
      projects: [{ project_id: 'project-1', name: 'Slides' }],
    });
  });

  it('默认列出 Workspace 和归档续读工具，隐藏联网工具；命令直接运行，不在这份清单里', async () => {
    const response = await fixture().useCase.tools({
      schema_version: 1,
      command: 'tools',
      action: 'list',
    });
    expect(response).toEqual({
      schema_version: 1,
      ok: true,
      command: 'tools',
      action: 'list',
      tools: [
        { name: 'list_files', description: 'list_files description' },
        { name: 'read_file', description: 'read_file description' },
        { name: 'grep', description: 'grep description' },
        { name: 'write_file', description: 'write_file description' },
        { name: 'edit_file', description: 'edit_file description' },
        { name: 'tool_output_read', description: 'tool_output_read description' },
      ],
    });
  });

  it('外部一并确认的 HTTP 请求断开时，停止它接纳的那次运行', async () => {
    const test = fixture([], { pendingExecution: new Promise<void>(() => {}) });
    const app = express().use(createConversationControlBridgeRouter({
      useCase: test.useCase, auditControl: test.auditControl, sourceCheckout: null,
      appInstanceId: 'test', appVersion: 'test', diagnostics: { error: vi.fn() },
    }));
    const server = app.listen(0, '127.0.0.1');
    onTestFinished(() => { server.close(); });
    await new Promise<void>(resolve => server.once('listening', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing test port');
    const controller = new AbortController();
    const request = fetch(`http://127.0.0.1:${address.port}/commands`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, signal: controller.signal,
      body: JSON.stringify({ schema_version: 1, command: 'commands',
        argv: ['needs', 'confirm'], project_id: 'project-1' }),
    });
    await vi.waitFor(() => expect(test.startRequests).toHaveLength(1));
    controller.abort();
    await expect(request).rejects.toMatchObject({ name: 'AbortError' });
    await vi.waitFor(() => expect(test.stopRequests).toEqual(['run-1']));
  });

  it('帮助、写错的参数和不能从外面运行的命令当场回答：不需要项目，不留对话，也不开始运行', async () => {
    const test = fixture([], {
      checkCommand: argv => ({ status: 'finished', result: { exitCode: argv.includes('--help') ? 0 : 2, stdout: 'usage\n', stderr: '' } }),
    });
    const request = { schema_version: 1, command: 'commands' } as const;
    const answer = { ...request, ok: true, status: 'finished', stdout: 'usage\n', stderr: '' };
    expect(await test.useCase.execute({ ...request, argv: ['base', '--help'] })).toEqual({ ...answer, exit_code: 0 });
    expect(await test.useCase.execute({ ...request, argv: ['base', 'raed'], project_id: 'typo' })).toEqual({ ...answer, exit_code: 2 });
    expect(test.startRequests).toEqual([]);
    expect(test.cliSessionWrites).toEqual([]);
  });

  it('命令在一段 CLI 会话里运行，与文件类工具续用同一段；回执带会话目录的本机路径', async () => {
    const test = fixture([], { conversationIds: ['cli-a', 'cli-b'] });
    const argv = ['slides', 'render', 'workspace:/季度汇报.slides', '--slides', '1-3'];
    const request = { schema_version: 1, command: 'commands', argv, project_id: 'project-1' } as const;
    expect(await test.useCase.commands(request)).toEqual({
      schema_version: 1, ok: true, command: 'commands', status: 'accepted', conversation_reused: false,
      receipt: expect.objectContaining({ conversation_id: 'cli-a', run_id: 'run-1' }),
      conversation_directory: '/linnya-data/conversations/cli-a',
    });
    // 命令同样走无模型的工具批次，参数原样交给工具；对话里写的是实际运行的命令，选项之后的内容不进消息。
    expect(test.startRequests[0]).toMatchObject({
      project_id: 'project-1',
      new_events: [{ content: 'CLI 运行命令：linnya slides render workspace:/季度汇报.slides' }],
      options: { host_tool_call: { tool_name: 'linnya_command', args: { argv }, completion_mode: 'yield_after_batch' } },
    });

    test.registerStartedRuns();
    const file = await test.useCase.tools({ schema_version: 1, command: 'tools', action: 'call', tool_name: 'write_file',
      args: { locator: 'workspace:/notes.md', content: '# Notes' }, project_id: 'project-1' });
    expect(file).toMatchObject({ conversation_reused: true, receipt: { conversation_id: 'cli-a' } });
    expect(file).not.toHaveProperty('conversation_directory');

    test.registerStartedRuns();
    expect(await test.useCase.commands({ ...request, new_session: true })).toMatchObject({ conversation_reused: false, receipt: { conversation_id: 'cli-b' } });
  });

  it('命令要读本机文件时先列出来；带上内容再发，才放进会话目录并开始运行', async () => {
    const test = fixture([], {
      checkCommand: () => ({ status: 'runnable', inputFiles: [{ option: '--file', path: './数据.json' }] }),
    });
    const request: ConversationControlCommandsRequest = { schema_version: 1, command: 'commands', project_id: 'project-1',
      argv: ['base', 'write', 'rows', 'workspace:/选题.base', '--file', './数据.json'] };
    expect(await test.useCase.commands(request)).toEqual({
      schema_version: 1, ok: true, command: 'commands', status: 'input_files_required', paths: ['./数据.json'],
    });
    expect(test.startRequests).toEqual([]);
    expect(test.cliSessionWrites).toEqual([]);

    expect(await test.useCase.commands({ ...request, input_files: [{ path: './数据.json', text: '[]' }] })).toMatchObject({ status: 'accepted' });
    expect(test.startRequests[0]?.options?.host_tool_call?.args).toEqual({
      argv: ['base', 'write', 'rows', 'workspace:/选题.base', '--file', 'inputs/数据.json'],
      input_files: [{ name: '数据.json', text: '[]' }],
    });
  });

  it('能运行的命令要写明是哪个项目；没写时说明怎么写', async () => {
    const test = fixture();
    await expect(test.useCase.commands({ schema_version: 1, command: 'commands', argv: ['history', 'workspace:/notes.md'] })).rejects.toMatchObject({
      code: 'invalid_request',
      message: 'Say which Linnya project this is for: add --project ID (linnya projects list shows the IDs), or --conversation ID.',
    });
    expect(test.startRequests).toEqual([]);
  });

  it('项目不存在时说明原因和怎么查项目，不留下对话也不开始运行', async () => {
    const test = fixture();
    const target = { schema_version: 1, project_id: 'typo' } as const;
    const refused = { code: 'project_not_found', message: 'Project not found: typo. Run linnya projects to list the projects.' };
    await expect(test.useCase.tools({ ...target, command: 'tools', action: 'call',
      tool_name: 'write_file', args: { locator: 'workspace:/a.md', content: '' } })).rejects.toMatchObject(refused);
    await expect(test.useCase.commands({ ...target, command: 'commands', argv: ['schedules', 'list'] })).rejects.toMatchObject(refused);
    await expect(test.useCase.send({ ...target, command: 'send', message: '你好' })).rejects.toMatchObject(refused);
    expect([...test.cliSessionWrites, ...test.sendConversationWrites]).toEqual([]);
    expect(test.startRequests).toEqual([]);
  });

  it('按项目创建可见工具会话，并要求 ToolNode 在批次后直接结算', async () => {
    const test = fixture();
    const response = await test.useCase.tools({
      schema_version: 1,
      command: 'tools',
      action: 'call',
      tool_name: 'write_file',
      args: { locator: 'workspace:/notes.md', content: '# Notes' },
      project_id: 'project-1',
    });
    expect(response).toMatchObject({
      action: 'call',
      tool_name: 'write_file',
      conversation_reused: false,
      receipt: { conversation_id: 'conversation-1', run_id: 'run-1' },
    });
    // 新建的 CLI 会话在运行前带上标题与 Linnya CLI 入口标记。
    expect(test.cliSessionWrites).toEqual([
      { conversationId: 'conversation-1', projectId: 'project-1', title: expect.stringMatching(/^Linnya CLI · /) },
    ]);
    expect(test.startRequests[0]).toMatchObject({
      conversation_id: 'conversation-1',
      project_id: 'project-1',
      new_events: [{ content: 'CLI 调用工具：write_file' }],
      options: {
        project_metadata: { id: 'project-1' },
        host_tool_call: {
          tool_name: 'write_file',
          completion_mode: 'yield_after_batch',
        },
      },
    });
  });

  it('只给项目的连续 CLI 调用续用同一段会话；超时、new_session 或该会话正在运行时另起一段', async () => {
    const test = fixture([], { conversationIds: ['cli-a', 'cli-b', 'cli-c', 'cli-d'] });
    const call = { schema_version: 1, command: 'tools', action: 'call', tool_name: 'write_file',
      args: { locator: 'workspace:/notes.md', content: '# Notes' }, project_id: 'project-1' } as const;

    const first = await test.useCase.tools(call);
    test.registerStartedRuns();
    test.setNow(115 + 29 * 60_000);
    const second = await test.useCase.tools(call);
    expect([first, second]).toMatchObject([
      { conversation_reused: false, receipt: { conversation_id: 'cli-a' } },
      { conversation_reused: true, receipt: { conversation_id: 'cli-a' } },
    ]);
    expect(test.cliSessionWrites).toHaveLength(1);

    // 显式要求新会话：即使上一段仍可续用也新建。
    test.registerStartedRuns();
    const fresh = await test.useCase.tools({ ...call, new_session: true });
    expect(fresh).toMatchObject({ conversation_reused: false, receipt: { conversation_id: 'cli-b' } });

    // 最近一段正在运行：不并进去也不排队，另起一段。
    test.registerStartedRuns('running');
    const parallel = await test.useCase.tools(call);
    expect(parallel).toMatchObject({ conversation_reused: false, receipt: { conversation_id: 'cli-c' } });

    // 超过 30 分钟没有活动：新建。
    test.registerStartedRuns();
    test.setNow(115 + 29 * 60_000 + 31 * 60_000);
    const later = await test.useCase.tools(call);
    expect(later).toMatchObject({ conversation_reused: false, receipt: { conversation_id: 'cli-d' } });
    expect(test.cliSessionWrites.map(write => write.conversationId)).toEqual(['cli-a', 'cli-b', 'cli-c', 'cli-d']);
  });

  it('两次调用同时选中一段空闲会话：后提交的另起一段；明确指定这段会话的报正忙', async () => {
    const test = fixture([], { conversationIds: ['cli-a', 'cli-b'] });
    const request: ConversationControlCommandsRequest = { schema_version: 1, command: 'commands', argv: ['base', 'read'], project_id: 'project-1' };
    await test.useCase.commands(request);
    test.registerStartedRuns();
    test.takeConversationAtStart('cli-a');

    expect(await test.useCase.commands(request)).toMatchObject({ conversation_reused: false, receipt: { conversation_id: 'cli-b' } });
    expect(test.cliSessionWrites.map(write => write.conversationId)).toEqual(['cli-a', 'cli-b']);
    expect(test.startRequests.map(started => started.conversation_id)).toEqual(['cli-a', 'cli-b']);

    test.registerStartedRuns();
    await expect(test.useCase.commands({ ...request, project_id: undefined, conversation_id: 'cli-a' }))
      .rejects.toMatchObject({ code: 'conversation_busy', retryable: true });
    expect(test.cliSessionWrites).toHaveLength(2);
  });

  it('只给项目时各执行者续用自己创建的 CLI 会话：名称不同、报与没报名称都不混用', async () => {
    const test = fixture([], { conversationIds: ['cli-claude', 'cli-codex', 'cli-unnamed'] });
    const call = { schema_version: 1, command: 'tools', action: 'call', tool_name: 'write_file',
      args: { locator: 'workspace:/notes.md', content: '# Notes' }, project_id: 'project-1' } as const;
    const callAs = async (executorName: string | undefined, conversationId?: string) => {
      const response = await test.useCase.tools({
        ...call,
        ...(executorName ? { executor_name: executorName } : {}),
        ...(conversationId ? { conversation_id: conversationId } : {}),
      });
      test.registerStartedRuns();
      return response;
    };

    const created = [await callAs('Claude Code')];
    test.setNow(115 + 60_000);
    created.push(await callAs('Codex'), await callAs(undefined));
    expect(created).toMatchObject([
      { conversation_reused: false, receipt: { conversation_id: 'cli-claude' } },
      { conversation_reused: false, receipt: { conversation_id: 'cli-codex' } },
      { conversation_reused: false, receipt: { conversation_id: 'cli-unnamed' } },
    ]);
    expect(test.cliSessionWrites.map(write => write.title)).toEqual([
      expect.stringMatching(/^Claude Code · /),
      expect.stringMatching(/^Codex · /),
      expect.stringMatching(/^Linnya CLI · /),
    ]);

    // 30 分钟内各自再调：都回到自己那段，Claude 不会因为别人的会话更新就进了别人的。
    test.setNow(115 + 29 * 60_000);
    const again = [await callAs('Claude Code'), await callAs('Codex'), await callAs(undefined)];
    expect(again).toMatchObject([
      { conversation_reused: true, receipt: { conversation_id: 'cli-claude' } },
      { conversation_reused: true, receipt: { conversation_id: 'cli-codex' } },
      { conversation_reused: true, receipt: { conversation_id: 'cli-unnamed' } },
    ]);

    // Codex 用 --conversation 显式接着 Claude 的会话调用，不改变这段会话属于谁。
    await callAs('Codex', 'cli-claude');
    const afterJoin = [await callAs('Codex'), await callAs('Claude Code')];
    expect(afterJoin).toMatchObject([
      { conversation_reused: true, receipt: { conversation_id: 'cli-codex' } },
      { conversation_reused: true, receipt: { conversation_id: 'cli-claude' } },
    ]);
    expect(test.cliSessionWrites).toHaveLength(3);
  });

  it('发消息和直接调用工具都把“经命令行进来、调用方自报是谁”记在这条用户消息上；没报名称时只记入口', async () => {
    const test = fixture([], { conversationIds: ['cli-a', 'cli-b'] });
    const call = { schema_version: 1, command: 'tools', action: 'call', tool_name: 'write_file',
      args: { locator: 'workspace:/notes.md', content: '# Notes' }, project_id: 'project-1', new_session: true } as const;
    await test.useCase.tools({ ...call, executor_name: 'Claude Code' });
    test.setRuns([]);
    await test.useCase.tools(call);
    test.setRuns([]);
    await test.useCase.send({ schema_version: 1, command: 'send', message: '把第二页改短', executor_name: 'Codex' });
    test.setRuns([]);
    await test.useCase.send({ schema_version: 1, command: 'send', message: '再检查一遍' });

    expect(test.startRequests.map(request => request.new_events?.[0]?.metadata)).toEqual([
      { sender: { entry: 'linnya_cli', name: 'Claude Code' } },
      { sender: { entry: 'linnya_cli' } },
      { sender: { entry: 'linnya_cli', name: 'Codex' } },
      { sender: { entry: 'linnya_cli' } },
    ]);
  });

  it('一个聊天模型都没配置时：直接读写文档照常接纳，发消息给 Linnya 的 Agent 说明原因和出路', async () => {
    const test = fixture([], { noChatModels: true });
    await test.useCase.tools({ schema_version: 1, command: 'tools', action: 'call', tool_name: 'write_file',
      project_id: 'project-1', args: { locator: 'workspace:/report.md', content: '# Report' } });
    expect(test.startRequests).toHaveLength(1);
    test.setRuns([run('completed')]);

    await expect(test.useCase.send({ schema_version: 1, command: 'send', message: '帮我写一份报告' }))
      .rejects.toMatchObject({
        code: 'capability_unavailable',
        message: expect.stringContaining('linnya tools call'),
      });
    expect(test.selectedAgentWrites).toEqual([]);
    expect(test.startRequests).toHaveLength(1);
  });

  it('没有聊天模型时仍接纳文档、图片和 PDF 页图读取，批次完成后交还 CLI 调用方', async () => {
    const test = fixture([], { noChatModels: true });
    const call = { schema_version: 1, command: 'tools', action: 'call', tool_name: 'read_file',
      project_id: 'project-1' } as const;
    const reads = [
      { locator: 'workspace:/notes.md' },
      { inode: 'inode-notes' },
      { locator: 'conversation:/slide.png' },
      { locator: 'file:///tmp/report.pdf' },
      { locator: 'file:///tmp/report.pdf', view: 'page_image', pages: '1' },
    ] as const;
    for (const args of reads) {
      await test.useCase.tools({ ...call, args });
      test.setRuns([run('completed')]);
    }
    expect(test.startRequests.map(request => request.options?.host_tool_call)).toEqual(
      reads.map(args => ({ tool_name: 'read_file', args, completion_mode: 'yield_after_batch' })),
    );
  });

  it('read_attachment 只读该会话工具消息已登记的附件，并按记录核对内容', async () => {
    const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 9, 8, 7]);
    const attachment = {
      id: 'read-file-pdf-page:2', kind: 'image' as const, assetId: 'asset-page-2', mediaType: 'image/jpeg' as const,
      byteLength: bytes.byteLength, width: 1087, height: 1536,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    };
    const toolMessage = ConversationUiMessageSchema.parse({
      ...activeInteractionMessage(),
      message_id: 'tool-message-image',
      attachments: [attachment],
      payload: { tool_call_id: 'tool-call-2', tool_name: 'read_file', status: 'success', phase: 'complete',
        data: { attachment_status: 'attached' }, started_at: 105, completed_at: 106 },
    });
    const readImage = vi.fn(async (assetId: string) => ({
      byteLength: bytes.byteLength, bytes: assetId === 'asset-page-2' ? bytes : Buffer.from([1]),
    }));
    const test = fixture([], { tailMessages: [toolMessage], attachmentImages: { readImage } });
    const read = (message_id: string, attachment_id: string) => test.useCase.tools({
      schema_version: 1, command: 'tools', action: 'read_attachment',
      conversation_id: 'conversation-1', message_id, attachment_id,
    });

    await expect(read('tool-message-image', attachment.id)).resolves.toMatchObject({
      action: 'read_attachment', attachment, content_base64: bytes.toString('base64'),
    });
    expect(readImage).toHaveBeenCalledWith('asset-page-2');
    await expect(read('tool-message-image', 'other')).rejects.toMatchObject({ code: 'invalid_request' });
    await expect(read('missing-message', attachment.id)).rejects.toMatchObject({ code: 'result_unavailable' });

    readImage.mockResolvedValueOnce({ byteLength: bytes.byteLength, bytes: Buffer.alloc(bytes.byteLength) });
    await expect(read('tool-message-image', attachment.id)).rejects.toMatchObject({ code: 'result_unavailable' });
    await expect(fixture([], { tailMessages: [toolMessage] }).useCase.tools({
      schema_version: 1, command: 'tools', action: 'read_attachment',
      conversation_id: 'conversation-1', message_id: 'tool-message-image', attachment_id: attachment.id,
    })).rejects.toMatchObject({ code: 'capability_unavailable' });
  });

  it.each(['/notes.md', 'workspace:document-id', 'conversation:notes.md', 'file:relative.md', ' workspace:/notes.md'])(
    '错误 locator %s 在 Flow 之前返回参数错误', async locator => {
      const test = fixture();
      const result = test.useCase.tools({ schema_version: 1, command: 'tools', action: 'call',
        tool_name: 'read_file', project_id: 'project-1', args: { locator } });
      await expect(result).rejects.toMatchObject({ code: 'invalid_request' });
      await expect(result).rejects.toThrow('READ_FILE_LOCATOR_INVALID');
      expect(test.startRequests).toHaveLength(0);
    },
  );

  it('已有会话继承项目，并拒绝项目不一致或未绑定项目的会话', async () => {
    const existing = fixture();
    await existing.useCase.tools({
      schema_version: 1,
      command: 'tools',
      action: 'call',
      tool_name: 'read_file',
      args: { locator: 'workspace:/notes.md' },
      conversation_id: 'conversation-1',
    });
    expect(existing.startRequests[0]).toMatchObject({ project_id: 'project-1' });

    const mismatch = fixture();
    await expect(
      mismatch.useCase.tools({
        schema_version: 1,
        command: 'tools',
        action: 'call',
        tool_name: 'read_file',
        args: { locator: 'workspace:/notes.md' },
        conversation_id: 'conversation-1',
        project_id: 'project-2',
      })
    ).rejects.toMatchObject({ code: 'invalid_request' });
    expect(mismatch.startRequests).toEqual([]);

    const projectless = fixture();
    projectless.setConversationProjectId(null);
    await expect(
      projectless.useCase.tools({
        schema_version: 1,
        command: 'tools',
        action: 'call',
        tool_name: 'read_file',
        args: { locator: 'workspace:/notes.md' },
        conversation_id: 'conversation-1',
      })
    ).rejects.toMatchObject({ code: 'invalid_request' });
  });

  it('models 返回可直接用于 CLI 选择的安全模型投影', async () => {
    const response = await fixture().useCase.models({
      schema_version: 1,
      command: 'models',
    });

    expect(response).toEqual({
      schema_version: 1,
      ok: true,
      command: 'models',
      chat: [
        {
          model_config_id: 'chat-model',
          model_name: 'chat-model-upstream',
          display_name: 'Chat Model',
          catalog_source: 'account',
          available: true,
          input_support: { user_image: true, tool_result_image: false },
        },
      ],
      image_generation: [
        {
          model_config_id: 'chatgpt-subscription-gpt-image-2',
          model_name: 'gpt-image-2',
          display_name: 'GPT Image 2',
          catalog_source: 'account',
          available: true,
        },
      ],
    });
  });

  it('显式研究 scope 沿正式 Flow 交接，保留原消息及指定模型，不另起运行器', async () => {
    const test = fixture();
    const request = ConversationControlSendRequestSchema.parse({
      schema_version: 1, command: 'send', message: '只用所给材料，正文不超过一千字。',
      project_id: 'project-1', selected_agent_id: 'research_v1', model_id: 'chat-model',
      research_scope: { question: 'Explain the sample.', reader: 'General reader', task_type: 'fixed', materials: ['workspace:/source.md'] },
    });
    await test.useCase.send(request);
    expect(test.startRequests).toHaveLength(1);
    expect(test.startRequests[0]).toMatchObject({
      project_id: 'project-1', new_events: [{ content: request.message }],
      options: { selected_agent_id: 'research_v1', model_id: 'chat-model',
        research_scope: request.research_scope },
    });
    expect(test.startRequests[0]?.options?.host_tool_call).toBeUndefined();
  });

  it('send 新建的对话在运行前有标题（消息开头），接着已有对话发消息时不改标题', async () => {
    const test = fixture();
    const first = await test.useCase.send({
      schema_version: 1, command: 'send', message: '做一份咖啡烘焙入门的演示稿\n5 页左右', project_id: 'project-1', executor_name: 'Codex',
    });
    test.setRuns([]);
    await test.useCase.send({
      schema_version: 1, command: 'send', message: '把第二页改短', project_id: 'project-1',
      conversation_id: first.receipt.conversation_id, executor_name: 'Codex',
    });

    expect(test.sendConversationWrites).toEqual([
      { conversationId: first.receipt.conversation_id, projectId: 'project-1', title: '做一份咖啡烘焙入门的演示稿' },
    ]);
    // 不带 Linnya CLI 入口标记：只给项目的工具调用不会续用到这段对话里。
    expect(test.cliSessionWrites).toEqual([]);
  });

  it('新会话 send 持久化 Agent 选择并只返回 Host acceptance identity', async () => {
    const test = fixture();
    const response = await test.useCase.send({
      schema_version: 1,
      command: 'send',
      message: '生成一份简单 PPT',
      selected_agent_id: ConversationSelectedAgentIdSchema.parse('plugin_agent_fixture'),
      image_generation_model_id: 'chatgpt-subscription-gpt-image-2',
    });

    expect(response.receipt).toEqual({
      conversation_id: 'conversation-1',
      user_message_id: 'message-1',
      turn_id: 'turn-1',
      run_id: 'run-1',
      execution_id: 'execution-1',
      agent_id: 'plugin_agent_fixture',
      accepted_at: 120,
    });
    expect(test.selectedAgentWrites).toEqual(['plugin_agent_fixture']);
    expect(test.startRequests[0]).toMatchObject({
      conversation_id: 'conversation-1',
      new_events: [{ type: 'user_input', content: '生成一份简单 PPT' }],
      options: {
        selected_agent_id: 'plugin_agent_fixture',
        imageGenerationModelId: 'chatgpt-subscription-gpt-image-2',
        run_lane: 'foreground',
      },
    });
  });

  it('续跑从历史继承项目，并将同一作用域交给 Agent 选择与 Flow', async () => {
    const test = fixture([run('completed')]);
    await test.useCase.send({
      schema_version: 1,
      command: 'send',
      message: '继续制作',
      conversation_id: 'conversation-1',
      selected_agent_id: ConversationSelectedAgentIdSchema.parse('plugin_agent_fixture'),
    });
    expect(test.startRequests[0]).toMatchObject({
      conversation_id: 'conversation-1',
      project_id: 'project-1',
      options: { project_metadata: { id: 'project-1' } },
    });
    expect(test.selectedAgentWrites).toEqual(['plugin_agent_fixture']);
  });

  it('续跑省略 agent 沿用保存的 Slides agent，新会话仍由正式默认选择', async () => {
    const continued = fixture([run('completed')]);
    await continued.useCase.send({ schema_version: 1, command: 'send', conversation_id: 'conversation-1', message: '继续' });
    expect(continued.startRequests[0]?.options?.selected_agent_id).toBe('slides_agent');
    expect(continued.selectedAgentWrites).toEqual([]);
    const fresh = fixture();
    await fresh.useCase.send({ schema_version: 1, command: 'send', message: '开始' });
    expect(fresh.startRequests[0]?.options?.selected_agent_id).toBeUndefined();
  });

  it.each([
    { stored: 'project-1', explicit: 'project-2' },
    { stored: null, explicit: 'project-1' },
    { stored: undefined, explicit: undefined },
  ])('续跑拒绝跨项目或不存在的会话，不产生持久化副作用：%j', async ({ stored, explicit }) => {
    const test = fixture();
    test.setConversationProjectId(stored);
    await expect(
      test.useCase.send({
        schema_version: 1,
        command: 'send',
        message: '继续',
        conversation_id: 'conversation-1',
        project_id: explicit,
        selected_agent_id: ConversationSelectedAgentIdSchema.parse('plugin_agent_fixture'),
      })
    ).rejects.toMatchObject({ code: 'invalid_request' });
    expect(test.startRequests).toEqual([]);
    expect(test.selectedAgentWrites).toEqual([]);
  });

  it('无项目聊天可正常续跑，不猜测 Workspace', async () => {
    const test = fixture();
    test.setConversationProjectId(null);
    await test.useCase.send({
      schema_version: 1,
      command: 'send',
      message: '继续聊天',
      conversation_id: 'conversation-1',
    });
    expect(test.startRequests).toHaveLength(1);
    expect(test.startRequests[0]?.project_id).toBeUndefined();
    expect(test.startRequests[0]?.options?.project_metadata).toBeUndefined();
  });

  it('在任何持久化或 Flow side effect 前拒绝不可用的图片模型', async () => {
    const test = fixture();
    await expect(
      test.useCase.send({
        schema_version: 1,
        command: 'send',
        message: '生成一份简单 PPT',
        selected_agent_id: ConversationSelectedAgentIdSchema.parse('plugin_agent_fixture'),
        image_generation_model_id: 'missing-image-model',
      })
    ).rejects.toMatchObject({ code: 'invalid_request' });
    expect(test.selectedAgentWrites).toEqual([]);
    expect(test.startRequests).toEqual([]);
  });

  it('在任何持久化或 Flow side effect 前拒绝不存在或用途错误的对话模型', async () => {
    const missing = fixture();
    await expect(
      missing.useCase.send({
        schema_version: 1,
        command: 'send',
        message: '不要创建失败会话',
        model_id: 'missing-chat-model',
        selected_agent_id: ConversationSelectedAgentIdSchema.parse('slides_agent'),
      })
    ).rejects.toMatchObject({ code: 'invalid_request' });
    expect(missing.selectedAgentWrites).toEqual([]);
    expect(missing.startRequests).toEqual([]);

    const wrongCapability = fixture();
    await expect(
      wrongCapability.useCase.send({
        schema_version: 1,
        command: 'send',
        message: '不要把图片模型当成对话模型',
        model_id: 'chatgpt-subscription-gpt-image-2',
      })
    ).rejects.toMatchObject({ code: 'invalid_request' });
    expect(wrongCapability.startRequests).toEqual([]);
  });

  it.each([false, true])(
    '暂停 settled=%s：只有已收口时才将普通 send 交给 Flow 原子接纳',
    async settled => {
      const test = fixture([run('paused', { pausedAt: settled ? 111 : undefined })]);
      const admission = test.useCase.send({
        schema_version: 1,
        command: 'send',
        message: '新的任务',
        conversation_id: 'conversation-1',
        selected_agent_id: ConversationSelectedAgentIdSchema.parse('plugin_agent_fixture'),
      });
      if (!settled) {
        await expect(admission).rejects.toMatchObject({ code: 'conversation_busy' });
        expect(test.selectedAgentWrites).toEqual([]);
        expect(test.startRequests).toEqual([]);
        return;
      }
      await expect(admission).resolves.toMatchObject({ command: 'send', ok: true });
      expect(test.startRequests).toHaveLength(1);
      expect(test.startRequests[0]).toMatchObject({
        new_events: [{ type: 'user_input', content: '新的任务' }],
      });
    }
  );

  it('已有活动 foreground run 时拒绝 send，不改 Agent 选择也不启动第二条 run', async () => {
    const test = fixture([run('awaiting_user')]);
    await expect(
      test.useCase.send({
        schema_version: 1,
        command: 'send',
        message: '不要覆盖当前 run',
        conversation_id: 'conversation-1',
        selected_agent_id: ConversationSelectedAgentIdSchema.parse('plugin_agent_fixture'),
      })
    ).rejects.toMatchObject({ code: 'conversation_busy' });
    expect(test.selectedAgentWrites).toEqual([]);
    expect(test.startRequests).toEqual([]);
  });

  it('resume 只恢复 exact settled pause，并把同一 fence 交给正式 Flow continuation', async () => {
    const test = fixture([run('paused', { pausedAt: 109, pauseReason: 'user_pause' })]);
    const response = await test.useCase.resume({
      schema_version: 1,
      command: 'resume',
      conversation_id: 'conversation-1',
      expected_run_id: 'run-1',
      expected_execution_id: 'execution-1',
      expected_updated_at: 110,
    });
    expect(response).toMatchObject({
      command: 'resume',
      receipt: {
        conversation_id: 'conversation-1',
        run_id: 'run-1',
        turn_id: 'turn-1',
        execution_id: 'execution-2',
      },
    });
    expect(response.receipt).not.toHaveProperty('user_message_id');
    expect(response.receipt).not.toHaveProperty('interaction_id');
    expect(test.resumeRequests).toEqual([{
      runId: 'run-1',
      expectedExecutionId: 'execution-1',
      expectedUpdatedAt: 110,
    }]);
    expect(test.startRequests).toEqual([]);
    expect(test.responseRequests).toEqual([]);
  });

  it.each([
    { status: 'paused' as const, pausedAt: 109, execution: 'stale', updatedAt: 110 },
    { status: 'paused' as const, pausedAt: 109, execution: 'execution-1', updatedAt: 109 },
    { status: 'paused' as const, pausedAt: undefined, execution: 'execution-1', updatedAt: 110 },
    { status: 'awaiting_user' as const, pausedAt: undefined, execution: 'execution-1', updatedAt: 110 },
  ])('resume 在 Host side effect 前拒绝 stale/unsettled/HITL：%j', async candidate => {
    const test = fixture([run(candidate.status, { pausedAt: candidate.pausedAt })]);
    await expect(test.useCase.resume({
      schema_version: 1,
      command: 'resume',
      conversation_id: 'conversation-1',
      expected_run_id: 'run-1',
      expected_execution_id: candidate.execution,
      expected_updated_at: candidate.updatedAt,
    })).rejects.toMatchObject({
      code: candidate.status === 'paused' && candidate.pausedAt !== undefined
        ? 'run_mismatch'
        : 'unsupported_runtime_state',
    });
    expect(test.resumeRequests).toEqual([]);
  });

  it('status 只暴露 public interaction，respond 从 Host owner 读取一次性凭证并沿用 run', async () => {
    const waiting = run('awaiting_user', {
      metadata: {
        lane: 'foreground',
        turnId: 'turn-1',
        executionId: 'execution-1',
        awaitingUser: {
          interaction: {
            interactionId: 'interaction-1',
            toolCallId: 'tool-call-1',
            checkpointRevision: 3,
            resumeToken: 'host-owner-token',
            status: 'pending',
          },
        },
      },
    });
    const test = fixture([waiting]);
    const status = await test.useCase.status({
      schema_version: 1,
      command: 'status',
      conversation_id: 'conversation-1',
    });
    expect(status.run?.pending_interaction).toEqual({
      interaction_id: 'interaction-1',
      tool_name: 'ppt_plan',
      prompt: '请确认演示文稿计划',
      form: { title: '三页计划' },
    });
    expect(JSON.stringify(status)).not.toContain('resume');

    await expect(
      test.useCase.respond({
        schema_version: 1,
        command: 'respond',
        conversation_id: 'conversation-1',
        project_id: 'project-2',
        expected_interaction_id: 'interaction-1',
        response: { kind: 'approve' },
      })
    ).rejects.toMatchObject({ code: 'invalid_request' });
    expect(test.responseRequests).toEqual([]);

    const response = await test.useCase.respond({
      schema_version: 1,
      command: 'respond',
      conversation_id: 'conversation-1',
      expected_interaction_id: 'interaction-1',
      response: { kind: 'approve' },
    });
    expect(response.receipt).toMatchObject({
      run_id: 'run-1',
      execution_id: 'execution-2',
      interaction_id: 'interaction-1',
    });
    expect(test.responseRequests[0]).toMatchObject({
      run_id: 'run-1',
      resume_token: 'host-owner-token',
      tool_name: 'ppt_plan',
      data: { action: 'approve' },
      interaction_status: 'approved',
      project_id: 'project-1',
      project_metadata: { id: 'project-1' },
    });
  });

  it('status 用同一次 running activation 的持久执行进度补充节点与步数', async () => {
    const test = fixture([
      run('running', {
        currentNode: 'user',
        iterationsUsed: 0,
        updatedAt: 110,
      }),
    ]);
    test.setExecutionProgress({
      savedAt: 120,
      currentNode: 'tool',
      runIterationsUsed: 18,
    });

    await expect(
      test.useCase.status({
        schema_version: 1,
        command: 'status',
        conversation_id: 'conversation-1',
      })
    ).resolves.toMatchObject({
      run: {
        status: 'running',
        current_node: 'tool',
        execution_steps_used: undefined,
        run_iterations_used: 18,
        iterations_used: 18,
      },
    });
  });

  it('status 不让恢复前的旧执行进度覆盖新的 running activation', async () => {
    const test = fixture([
      run('running', {
        currentNode: 'llm',
        iterationsUsed: 20,
        updatedAt: 150,
        metadata: {
          lane: 'foreground',
          turnId: 'turn-1',
          executionId: 'execution-2',
        },
      }),
    ]);
    test.setExecutionProgress({
      savedAt: 140,
      currentNode: 'wait_user',
      runIterationsUsed: 19,
    });

    await expect(
      test.useCase.status({
        schema_version: 1,
        command: 'status',
        conversation_id: 'conversation-1',
      })
    ).resolves.toMatchObject({
      run: {
        execution_id: 'execution-2',
        current_node: 'llm',
        iterations_used: 20,
      },
    });
  });

  it('status 在终态 checkpoint 已清理时仍分别显示最近 execution 与 run 累计步数', async () => {
    const test = fixture([run('completed', { iterationsUsed: 27 })]);
    test.setLatestExecutionSteps(6);

    await expect(
      test.useCase.status({
        schema_version: 1,
        command: 'status',
        conversation_id: 'conversation-1',
      })
    ).resolves.toMatchObject({
      run: {
        status: 'completed',
        execution_steps_used: 6,
        run_iterations_used: 27,
        iterations_used: 27,
      },
    });
  });

  it('终态 execution telemetry 读取失败时仍返回 RunRegistry 状态', async () => {
    const test = fixture([run('failed', { iterationsUsed: 27 })]);
    test.setLatestExecutionStepsError(new Error('telemetry unavailable'));

    await expect(
      test.useCase.status({
        schema_version: 1,
        command: 'status',
        conversation_id: 'conversation-1',
      })
    ).resolves.toMatchObject({
      run: {
        status: 'failed',
        run_iterations_used: 27,
        iterations_used: 27,
      },
    });
    const response = await test.useCase.status({
      schema_version: 1,
      command: 'status',
      conversation_id: 'conversation-1',
    });
    expect(response.run?.execution_steps_used).toBeUndefined();
  });

  it('stop 等待 owner 终态后返回真实 cancelled outcome', async () => {
    const test = fixture([run('running')]);
    await expect(
      test.useCase.stop({
        schema_version: 1,
        command: 'stop',
        conversation_id: 'conversation-1',
        expected_run_id: 'run-1',
        reason: 'benchmark timeout',
      })
    ).resolves.toMatchObject({
      outcome: 'cancelled',
      completed_at: 140,
      requested_reason: 'benchmark timeout',
    });
  });

  it('exact stop 可重查旧终态，不能停止同会话新 run；错误身份不调用 owner', async () => {
    const test = fixture([run('cancelled'), run('running', { runId: 'run-new' })]);
    await expect(test.useCase.stop({ schema_version: 1, command: 'stop', conversation_id: 'conversation-1', expected_run_id: 'run-1', reason: 'retry' }))
      .resolves.toMatchObject({ outcome: 'cancelled', run_id: 'run-1' });
    expect(test.stopRequests).toEqual(['run-1']);
    await expect(test.useCase.status({ schema_version: 1, command: 'status', conversation_id: 'conversation-1' }))
      .resolves.toMatchObject({ run: { run_id: 'run-new', status: 'running' } });
    await expect(test.useCase.stop({ schema_version: 1, command: 'stop', conversation_id: 'conversation-1', expected_run_id: 'foreign-run', reason: 'retry' }))
      .rejects.toMatchObject({ code: 'run_not_found' });
    expect(test.stopRequests).toEqual(['run-1']);
  });

  it('result 只读取目标 terminal run 的 final_answer，不回退到其它消息', async () => {
    const test = fixture([run('completed', { updatedAt: 130 })]);
    await expect(
      test.useCase.result({
        schema_version: 1,
        command: 'result',
        conversation_id: 'conversation-1',
        run_id: 'run-1',
      })
    ).resolves.toMatchObject({
      result_status: 'available',
      message: { message_id: 'answer-1', run_id: 'run-1' },
    });

    test.removeFinalAnswer();
    await expect(
      test.useCase.result({
        schema_version: 1,
        command: 'result',
        conversation_id: 'conversation-1',
        run_id: 'run-1',
      })
    ).resolves.toMatchObject({
      result_status: 'unavailable',
      reason: 'final_answer_missing',
    });
  });

  it('off 可切档、查询；控制只修改当前实例且生产环境拒绝直接命令', async () => {
    const first = fixture([]);
    const other = fixture([]);
    const query = { schema_version: 1, command: 'audit_level' } as const;
    expect(await first.useCase.execute(query)).toMatchObject({ level: 'off' });
    for (const level of ['behavior', 'response', 'stream', 'off'] as const) {
      expect(await first.useCase.execute({ ...query, level })).toMatchObject({ level });
      expect(await first.useCase.execute(query)).toMatchObject({ level });
      expect(await other.useCase.execute(query)).toMatchObject({ level: 'off' });
    }
    const packaged = fixture([], { auditAllowed: false });
    await expect(packaged.useCase.execute(query)).rejects.toMatchObject({
      code: 'capability_unavailable', message: '生产环境不提供审计',
    });
    await expect(packaged.useCase.execute({ ...query, level: 'stream' })).rejects.toMatchObject({
      code: 'capability_unavailable', message: '生产环境不提供审计',
    });
  });

  it('生产 Host 直接 HTTP 调用读审计或切档也拒绝，不依赖客户端能力检查', async () => {
    const test = fixture([], { auditAllowed: false });
    const app = express();
    app.use(createConversationControlBridgeRouter({
      useCase: test.useCase, auditControl: test.auditControl, sourceCheckout: null,
      appInstanceId: 'packaged-test', appVersion: 'test', diagnostics: { error() {} },
    }));
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>(resolve => server.once('listening', resolve));
    try {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Missing test port');
      for (const command of [
        { command: 'audit_level' }, { command: 'audit_level', level: 'stream' },
        { command: 'audit', conversation_id: 'conversation-1', run_id: 'run-1' },
      ]) {
        const response = await fetch(`http://127.0.0.1:${address.port}/commands`, {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ schema_version: 1, ...command }),
        });
        expect(response.status).toBe(409);
        expect(await response.json()).toMatchObject({
          error: { code: 'capability_unavailable', message: '生产环境不提供审计' },
        });
      }
    } finally {
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
  });

  it('audit 只投影安全聚合字段并保留 telemetry 尽力而为语义', async () => {
    const test = fixture([run('completed', { updatedAt: 130 })]);
    await expect(
      test.useCase.audit({
        schema_version: 1,
        command: 'audit',
        conversation_id: 'conversation-1',
        run_id: 'run-1',
      })
    ).resolves.toMatchObject({
      command: 'audit',
      requested_run_id: 'run-1',
      completeness: {
        run_registry: 'complete',
        event_store: 'complete',
        telemetry: 'best_effort',
      },
      llm: {
        provider_actual_calls: 1,
        actual_tokens: { input_tokens: 20, output_tokens: 5, cache_read_tokens_reported: 15 },
      },
      tools: { calls: 1, failed_calls: 0 },
      context_compaction: {
        observations: 2,
        attempts: 1,
        by_run: [
          {
            run_id: 'run-1',
            events: [
              { generation_attempted: true, outcome: 'completed' },
              { generation_attempted: false, outcome: 'insufficient' },
            ],
          },
        ],
      },
    });

    await expect(
      test.useCase.audit({
        schema_version: 1,
        command: 'audit',
        conversation_id: 'conversation-1',
        run_id: 'missing-run',
      })
    ).rejects.toMatchObject({ code: 'run_not_found' });
  });

  it('生产 runtime 关闭审计时返回 capability_unavailable', async () => {
    const test = fixture([run('completed')], { auditAllowed: false });
    await expect(
      test.useCase.audit({
        schema_version: 1,
        command: 'audit',
        conversation_id: 'conversation-1',
        run_id: 'run-1',
      })
    ).rejects.toMatchObject({
      code: 'capability_unavailable',
      message: '生产环境不提供审计',
    });
  });
});

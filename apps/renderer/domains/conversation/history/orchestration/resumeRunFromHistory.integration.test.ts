import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import {
  createSSEFinalAnswerChunkEvent,
  createSSEFinalAnswerEvent,
  createSSERunStatusEvent,
  createSSEToolOutputEvent,
  createSSETransportEndEvent,
  RunIdSchema,
  type SSEEvent,
} from '@linnlabs/linnkit/contracts';
import { clearRendererPluginRegistryForTest, registerRendererPlugin } from '@/app/plugins/registry';
import { useEnabledPluginsStore } from '@/app/plugins/enabledPluginsStore';
import { createToolPresentationProjectionPort } from '@/app/plugins/orchestration/createToolPresentationProjectionPort';
import { conversationMessageIdFromToolIdentity, type ConversationActiveRunResponse } from '@app/schemas';
import { commandExecutionToolConfigs } from '../../features/command-execution-presentation';
import { continueInteractiveRun, useInteractiveRunStore } from '../../features/interactive-run';
import * as runApi from '../../features/interactive-run/orchestration/interactiveRunApi';
import { messageWindowApi } from '../../message-window/orchestration/messageWindowApi';
import { readUiMessagesWindowDto } from '../../message-window/functions/uiMessagesDtoGuards';
import { registerToolPresentationProjectionPort } from '../../ports/toolPresentationProjectionPort';
import { useConversationProjectionActions } from '../../projectionActions';
import * as conversationService from '../../services/conversationService';
import { useToolingFlowOrchestrator } from '../../services/orchestration/toolingFlowOrchestrator';
import { useAssistantStore } from '../../store/assistantStore';
import type { ToolCallMessage } from '../../types';
import { commonToolConfigs } from '../../ui/tools/configs/common';
import { useHistoryLoader } from '../loader';
import { historyApiService } from '../services/historyApiService';

vi.mock('@/app/navigation', () => ({
  useNavigationScope: () => ({
    currentScope: { kind: 'linnya-assistant' },
    currentProjectId: null,
    rememberLastActiveConversation: vi.fn(),
  }),
}));

const conversationId = 'opened-from-history';
const turnId = 'turn-1';
const runId = RunIdSchema.parse('run-1');
const scope = { run_id: runId, execution_id: 'execution-resumed', lane: 'foreground', visibility: 'conversation' } as const;
const questions = [{
  id: 'light', type: 'single', question: '灯光要暖光还是白光？', required: true, allowOther: true,
  options: [{ id: 'warm', label: '暖光' }, { id: 'white', label: '白光' }],
}];
const questionnaire = { questionnaireId: 'qn-1', allowSkip: true, submitLabel: '提交', questions };
const answers = { answers: { light: 'warm' }, multiAnswers: {}, textAnswers: {}, otherAnswers: {} };

function toolRow(sortSeq: number, toolCallId: string, toolName: string, args: object, extra: object = {}) {
  const messageId = conversationMessageIdFromToolIdentity(runId, toolCallId);
  return {
    conversation_id: conversationId, run_id: runId, turn_id: turnId, presentation: null,
    message_id: messageId, merge_key: messageId, role: 'assistant', message_type: 'tool_calls',
    sort_seq: sortSeq, timestamp: sortSeq, content: null,
    payload: { tool_call_id: toolCallId, tool_name: toolName, status: 'loading', phase: 'update', args, started_at: sortSeq, ...extra },
  };
}

const askRow = toolRow(2, 'ask-1', 'ask', { questions }, {
  data: questionnaire,
  interaction: { status: 'active', interactionId: 'interaction-1', runId, checkpointRevision: 2, resumeToken: 'resume-1' },
});
/** 和提问同一批、排在后面的命令：等用户答完才执行，执行时不会再发一次入参。 */
const shellRow = toolRow(3, 'shell-1', 'shell', { command: 'ls', description: '列出文件' });

const shellOutput = createSSEToolOutputEvent('shell-output', conversationId, turnId, 'shell', 'shell-1', {
  status: 'success',
  observation: 'command_control: {"protocol_version":1,"kind":"shell_model_control","status":"rejected","code":"approval_denied"}',
  data: { status: 'rejected', presentationText: 'The command was not approved.', code: 'approval_denied' },
}, scope);

/** 只替换 HTTP 边界：历史窗口、控制面和续跑事件流都按 Host 的真实形状给出。 */
async function openFromHistory(rows: readonly object[], run: NonNullable<ConversationActiveRunResponse['run']>): Promise<void> {
  vi.spyOn(historyApiService, 'fetchMetadata').mockResolvedValue({
    conversation_id: conversationId, title: '灯光', created_at: 1, last_event_at: 3, event_count: 3,
    user_message_count: 1, project_id: null, is_pinned: false, selected_agent_id: null, current_revision: 3,
  });
  vi.spyOn(runApi, 'fetchActiveForegroundRun').mockResolvedValue({ conversation_id: conversationId, run });
  vi.spyOn(messageWindowApi, 'readTail').mockResolvedValue(readUiMessagesWindowDto({
    success: true, conversation_id: conversationId, revision: 3, has_more_before: false, has_more_after: false,
    leading_turn: null, foldable_turn_ids: [], citation_dependencies: {},
    messages: [
      { conversation_id: conversationId, run_id: runId, turn_id: turnId, merge_key: null, presentation: null,
        message_id: 'question-1', role: 'user', message_type: 'user_input', sort_seq: 1, timestamp: 1, content: '帮我定灯光', payload: null },
      ...rows,
    ],
  }));
  await expect(useHistoryLoader().loadConversation(conversationId)).resolves.toMatchObject({ status: 'committed' });
}

function streamResumedRun(outputs: readonly SSEEvent[]): void {
  vi.spyOn(conversationService, 'streamConversation').mockImplementation(async (_request, callbacks) => {
    const answer = createSSEFinalAnswerEvent('answer-1', conversationId, turnId, '好', {
      ...scope, completion_reason: 'terminal',
    });
    for (const event of [
      createSSERunStatusEvent('resumed', conversationId, turnId, { ...scope, status: 'running' }),
      ...outputs,
      createSSEFinalAnswerChunkEvent('answer-chunk', conversationId, turnId, 'answer-1', 0, '好', { ...scope, is_last: true }),
      answer,
      createSSERunStatusEvent('completed', conversationId, turnId, { ...scope, status: 'completed' }),
    ]) await callbacks.onEvent?.(event);
    const event = createSSETransportEndEvent('end', conversationId, turnId, { ...scope, reason: 'complete' });
    await callbacks.onTransportEnd?.(event);
    return { kind: 'ended', event };
  });
}

function toolCard(toolCallId: string): ToolCallMessage | undefined {
  return useAssistantStore().activeMessages.find((message): message is ToolCallMessage =>
    message.type === 'tool_calls' && message.metadata.tool_call_id === toolCallId);
}

describe('从历史打开的对话继续运行', () => {
  let unregister: () => void;

  beforeEach(() => {
    setActivePinia(createPinia());
    clearRendererPluginRegistryForTest();
    registerRendererPlugin({
      meta: { id: 'tools', name: 'Tools', version: '1', description: 'Tools', developer: 'Linnya', builtin: true, required: true },
      toolCards: { ask: commonToolConfigs.ask, shell: commandExecutionToolConfigs.shell },
    });
    useEnabledPluginsStore().seedFromRegisteredRendererPlugins();
    unregister = registerToolPresentationProjectionPort(createToolPresentationProjectionPort());
  });

  afterEach(() => {
    unregister();
    clearRendererPluginRegistryForTest();
    vi.restoreAllMocks();
  });

  it('回答提问后，问卷保留题目和答案，同一批排在后面的命令也正常显示', async () => {
    await openFromHistory([askRow, shellRow], {
      run_id: runId, turn_id: turnId, execution_id: 'execution-1', status: 'awaiting_user', lane: 'foreground', started_at: 1,
      pending_interaction: { interaction_id: 'interaction-1', run_id: runId, tool_call_id: 'ask-1', checkpoint_revision: 2, resume_token: 'resume-1' },
    });
    streamResumedRun([
      createSSEToolOutputEvent('ask-output', conversationId, turnId, 'ask', 'ask-1', {
        status: 'success', observation: '答案: 暖光', data: { answers },
      }, { ...scope, metadata: { interaction: { status: 'submitted', submittedAt: 4, response: answers } } }),
      shellOutput,
    ]);

    await useToolingFlowOrchestrator().concludeAskQuestionsInteraction({
      observation: '答案: 暖光', isSkipped: false, toolCallId: 'ask-1', toolName: 'ask', answersPayload: answers,
    });

    expect(toolCard('ask-1')?.toolPresentation).toMatchObject({
      status: 'success',
      data: { questionnaire: { kind: 'canonical', data: { questions } }, interaction: { type: 'submitted', userAnswers: answers } },
    });
    expect(toolCard('shell-1')?.toolPresentation).toMatchObject({ status: 'success', data: { command: 'ls' } });
    expect(useAssistantStore().activeMessages.map(message => message.type))
      .toEqual(['user_input', 'tool_calls', 'tool_calls', 'final_answer']);
    expect(useInteractiveRunStore().snapshotFor(conversationId)).toMatchObject({ status: 'completed' });
  });

  it('继续已暂停的运行后，暂停时没跑完的命令正常显示', async () => {
    await openFromHistory([shellRow], {
      run_id: runId, turn_id: turnId, execution_id: 'execution-1', status: 'paused', lane: 'foreground', started_at: 1,
      pause: { settled: true, updated_at: 3 },
    });
    streamResumedRun([shellOutput]);

    await continueInteractiveRun(conversationId, useConversationProjectionActions());

    expect(toolCard('shell-1')?.toolPresentation).toMatchObject({ status: 'success', data: { command: 'ls' } });
    expect(useInteractiveRunStore().snapshotFor(conversationId)).toMatchObject({ status: 'completed' });
  });
});

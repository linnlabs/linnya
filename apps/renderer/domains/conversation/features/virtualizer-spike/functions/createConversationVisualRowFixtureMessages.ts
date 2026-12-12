import type { AnswerMessage, BaseMessage, ThoughtMessage, ToolCallMessage } from '../../../types';
import {
  ConversationTerminalAnswerMessageMetadataSchema,
  ConversationThoughtMessageMetadataSchema,
  ConversationToolMessageMetadataSchema,
  ConversationUserMessageMetadataSchema,
  type KnowledgeSearchResult,
  type JsonValue,
  type SubagentArgs,
  type SubagentResult,
  type WebSearchResult,
} from '@app/schemas';
import { projectToolCardPresentation } from '../../../ports/toolPresentationProjectionPort';
import { buildToolResultFromMessage } from '../../../services/message/tool/buildToolResultFromMessage';

const FIXTURE_RUN_ID = 'run_visual-row-fixture';

function answer(id: string, content: string, timestamp: number, turnId: string): AnswerMessage {
  return {
    id,
    role: 'assistant',
    type: 'final_answer',
    content,
    timestamp,
    metadata: ConversationTerminalAnswerMessageMetadataSchema.parse({
      answer_id: id,
      turn_id: turnId,
      run_id: FIXTURE_RUN_ID,
      is_complete: true,
      completion_reason: 'terminal',
      first_token_at: timestamp,
    }),
  };
}

function thought(id: string, content: string, timestamp: number, turnId: string): ThoughtMessage {
  return {
    id,
    role: 'assistant',
    type: 'thought',
    content,
    timestamp,
    metadata: ConversationThoughtMessageMetadataSchema.parse({
      turn_id: turnId,
      run_id: FIXTURE_RUN_ID,
      is_complete: true,
      thought_started_at: timestamp,
      thought_completed_at: timestamp,
    }),
  };
}

function tool(params: {
  readonly id: string;
  readonly toolCallId: string;
  readonly toolName: string;
  readonly timestamp: number;
  readonly turnId: string;
  readonly args?: Record<string, JsonValue>;
  readonly data: JsonValue;
  readonly observation: string;
  readonly subrunTrace?: Record<string, unknown>;
  readonly subrunTraceVersion?: number;
}): ToolCallMessage {
  const metadata = ConversationToolMessageMetadataSchema.parse({
    tool_call_id: params.toolCallId,
    tool_name: params.toolName,
    status: 'success',
    phase: 'complete',
    args: params.args,
    data: params.data,
    turn_id: params.turnId,
    run_id: FIXTURE_RUN_ID,
    started_at: params.timestamp,
    completed_at: params.timestamp,
    subrunTrace: params.subrunTrace,
    subrunTraceVersion: params.subrunTraceVersion,
  });
  // 夹具直接生成 Renderer 消息，也要经过正式卡片投影，才能覆盖真实的测量与展开路径。
  const toolPresentation = projectToolCardPresentation({
    sourceToolName: metadata.tool_name,
    toolCallId: metadata.tool_call_id,
    args: metadata.args ?? {},
    result: buildToolResultFromMessage(params.observation, metadata),
    status: metadata.status,
    phase: metadata.phase,
  });
  return {
    id: params.id,
    role: 'assistant',
    type: 'tool_calls',
    content: params.observation,
    timestamp: params.timestamp,
    metadata,
    ...(toolPresentation ? { toolPresentation } : {}),
  };
}

export function createConversationVisualRowFixtureMessages(): BaseMessage[] {
  const webQuery = 'A deliberately long query used to verify conversation-column containment';
  const subagentDescription = 'Inspect virtual row behavior';
  const subagentType = 'deep_research_scout';
  const childQuery = 'Check virtual row measurement';
  const childArgs = { query: childQuery };
  return [
    {
      id: 'visual-user-1',
      role: 'user',
      type: 'user_input',
      content: 'Summarize the migration evidence.',
      timestamp: 1,
      metadata: ConversationUserMessageMetadataSchema.parse({
        turn_id: 'turn_visual-user-1',
        run_id: FIXTURE_RUN_ID,
        agent_work: {
          duration_ms: 372_000,
          ended_at: 2,
          outcome: 'completed',
        },
      }),
    },
    answer('visual-answer-1', '# Evidence\n\nCitation [@ab1234]\n\n```ts\nconst stable = true;\n```', 2, 'turn_visual-user-1'),
    ...Array.from({ length: 12 }, (_, index) => thought(
      `visual-transfer-thought-${index + 1}`,
      `Transfer separation ${index + 1}`,
      2.1 + index / 100,
      'turn_visual-user-1',
    )),
    answer('visual-answer-1-terminal', '| Gate | Result |\n| --- | --- |\n| Transfer | Equivalent |\n\n![Fixture](data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==)', 2.9, 'turn_visual-user-1'),
    {
      id: 'visual-user-2',
      role: 'user',
      type: 'user_input',
      content: 'Run the visual-row task group.',
      timestamp: 3,
    },
    thought('visual-card-thought', 'Checking card grouping and independent measurement.', 5, 'turn_visual-user-2'),
    tool({
      id: 'visual-card-web-search',
      toolCallId: 'visual-web-search-call',
      toolName: 'web_search',
      timestamp: 5.5,
      turnId: 'turn_visual-user-2',
      args: { query: webQuery },
      observation: 'Found one source for the layout fixture.',
      data: {
        query: webQuery,
        resultCount: 1,
        citations: {
          query: webQuery,
          searchMode: 'web',
          citations: [
            {
              sourceType: 'web',
              ref: 'ab2345',
              index: 1,
              docTitle: 'A deliberately long search result title that must remain inside the conversation column even when upstream content has no useful visual breakpoint',
              url: 'https://example.com/research/this-is-an-intentionally-long-path-without-a-natural-breakpoint-for-the-layout-regression-fixture',
              snippet: 'External search snippets can be long and unpredictable. The shared tool-message layout must contain this content without creating horizontal overflow or extending beyond the conversation column.',
              siteName: 'Fixture Site With A Long Display Name',
              publishedAt: '2026-07-20',
            },
          ],
        },
        evidence_store: { bundle_id: 'fixture-web-search' },
      } satisfies WebSearchResult['data'],
    }),
    tool({
      id: 'visual-card-subagent',
      toolCallId: 'visual-subagent-call',
      toolName: 'subagent',
      timestamp: 6,
      turnId: 'turn_visual-user-2',
      args: {
        description: subagentDescription,
        prompt: 'Check that the child process card can be measured after expanding.',
        subagent_type: subagentType,
      } satisfies SubagentArgs,
      observation: 'The subagent finished checking row measurement.',
      data: {
        description: subagentDescription,
        subagent_type: subagentType,
        model_id: 'fixture-model',
        subrun_ids: ['visual-subrun'],
        status: 'completed',
        final_answer: 'Row measurement checked.',
        artifacts: [],
      } satisfies SubagentResult['data'],
      subrunTraceVersion: 3,
      subrunTrace: {
          'visual-subrun': {
            subrun_id: 'visual-subrun',
            events: [
              {
                type: 'subrun_trace',
                id: 'visual-subrun-decision',
                conversation_id: 'visual-row-fixture',
                turn_id: 'turn_visual-user-2',
                timestamp: 6.5,
                parent_tool_call_id: 'visual-subagent-call',
                subrun_id: 'visual-subrun',
                source_event_id: 'visual-child-decision',
                kind: 'tool_call_decision',
                tool_calls: [{ tool_name: 'knowledge_search', tool_call_id: 'visual-search-call', args: childArgs }],
              },
              {
                type: 'subrun_trace',
                id: 'visual-subrun-process',
                conversation_id: 'visual-row-fixture',
                turn_id: 'turn_visual-user-2',
                timestamp: 7,
                parent_tool_call_id: 'visual-subagent-call',
                subrun_id: 'visual-subrun',
                source_event_id: 'visual-child-process',
                kind: 'tool_process',
                tool_name: 'knowledge_search',
                tool_call_id: 'visual-search-call',
                phase: 'start',
                status: 'loading',
                args: childArgs,
              },
              {
                type: 'subrun_trace',
                id: 'visual-subrun-output',
                conversation_id: 'visual-row-fixture',
                turn_id: 'turn_visual-user-2',
                timestamp: 8,
                parent_tool_call_id: 'visual-subagent-call',
                subrun_id: 'visual-subrun',
                source_event_id: 'visual-child-output',
                kind: 'tool_output',
                tool_name: 'knowledge_search',
                tool_call_id: 'visual-search-call',
                status: 'success',
                output: {
                  data: {
                    query: childQuery,
                    search_strategy: 'shallow',
                    search_mode: 'global',
                    doc_name: null,
                    citations: { query: childQuery, searchMode: 'global', citations: [] },
                  },
                  observation: 'No matching sources for the fixture.',
                } satisfies KnowledgeSearchResult,
              },
            ],
          },
      },
    }),
    answer('visual-card-answer', '| Gate | Result |\n| --- | --- |\n| Card rows | Independent |\n| Copy | Data-backed |', 9, 'turn_visual-user-2'),
    {
      id: 'visual-user-3',
      role: 'user',
      type: 'user_input',
      content: 'Confirm the final state.',
      timestamp: 10,
    },
    // 尾部必须明显高于 Electron 内容区，确保滚到底后首轮回答在 overscan 外。
    // 这样复制/转存门禁验证的确是“数据层可用、DOM 已卸载”，不受窗口高度影响。
    ...Array.from({ length: 48 }, (_, index) => thought(
      `visual-tail-thought-${index + 1}`,
      `Tail pass ${index + 1}: keeping the earlier answer outside the mounted range.`,
      10.1 + index / 100,
      'turn_visual-user-3',
    )),
    answer('visual-answer-3', 'The isolated canvas remains separate from production.', 11, 'turn_visual-user-3'),
  ];
}

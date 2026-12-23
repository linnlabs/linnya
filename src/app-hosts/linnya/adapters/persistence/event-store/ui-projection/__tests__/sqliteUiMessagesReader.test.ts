import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createSubRunTraceEvent,
  createToolOutputEvent,
  RunIdSchema,
  ToolCallIdSchema,
  type SerializableJsonRecord,
} from '@linnlabs/linnkit/contracts';
import {
  conversationMessageIdFromToolIdentity,
  type ConversationAttachmentRef,
} from '@app/schemas';
import { CONVERSATION_SCHEMAS } from '../../conversation.schema';
import {
  readWindowRefresh,
  readAfter,
  readAround,
  readBefore,
  readRunFinalAnswer,
  readSubrunTrace,
  readTail,
  readTurnIndex,
} from '../sqliteUiMessagesReader';
import { writeUiMessageRow } from '../sqliteUiMessageRow';
import { SqliteSubrunTraceHistoryProjector } from '../../../subrun-trace-history/sqliteSubrunTraceHistoryProjector';
import { SqliteConversationCitationFactIndex } from '../sqliteCitationFactIndex';

interface TestMessageSeed {
  readonly messageId: string;
  readonly sortSeq: number;
  readonly messageType?: string;
  readonly content?: string | null;
  readonly presentation?: string | null;
  readonly attachments?: readonly ConversationAttachmentRef[];
  readonly runId?: string;
  readonly turnId?: string;
}

function createDb(path = ':memory:'): Database.Database {
  const db = new Database(path);
  db.exec(`
    CREATE TABLE projects (id TEXT PRIMARY KEY);
    CREATE TABLE assets (id TEXT PRIMARY KEY);
  `);
  for (const schema of CONVERSATION_SCHEMAS) {
    db.exec(schema);
  }
  return db;
}

function seedConversation(db: Database.Database, conversationId: string): void {
  db.prepare(
    `
    INSERT INTO conversations (
      conversation_id,
      title,
      created_at,
      last_event_at,
      total_events,
      user_message_count
    )
    VALUES (?, 'conversation', 1, 1, 0, 0)
  `
  ).run(conversationId);
}

function seedProjectionState(
  db: Database.Database,
  conversationId: string,
  status: 'pending' | 'ready',
  revision: number
): void {
  db.prepare(
    `
    INSERT INTO conversation_ui_projection_state (
      conversation_id,
      status,
      revision,
      last_event_rowid,
      rebuilt_at
    )
    VALUES (?, ?, ?, 0, 1)
  `
  ).run(conversationId, status, revision);
}

function seedMessage(db: Database.Database, conversationId: string, seed: TestMessageSeed): void {
  const messageType = seed.messageType ?? 'final_answer';
  const payloadJson =
    messageType === 'user_input'
      ? null
      : JSON.stringify({
          answer_id: seed.messageId,
          is_complete: true,
          completion_reason: 'terminal',
          first_token_at: seed.sortSeq * 100,
        });
  db.prepare(
    `
    INSERT INTO conversation_ui_messages (
      message_id,
      conversation_id,
      turn_id,
      role,
      message_type,
      sort_seq,
      timestamp,
      content,
      attachments_json,
      payload_json,
      merge_key,
      presentation,
      run_id
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `
  ).run(
    seed.messageId,
    conversationId,
    seed.turnId ?? `turn-${seed.messageId}`,
    messageType === 'user_input' ? 'user' : 'assistant',
    messageType,
    seed.sortSeq,
    seed.sortSeq * 100,
    seed.content ?? seed.messageId,
    seed.attachments ? JSON.stringify(seed.attachments) : null,
    payloadJson,
    null,
    seed.presentation ?? null,
    seed.runId ?? 'run-reader'
  );
}

function seedWebSearchToolMessage(params: {
  readonly db: Database.Database;
  readonly conversationId: string;
  readonly messageId: string;
  readonly turnId: string;
  readonly sortSeq: number;
  readonly ref: string;
  readonly url: string;
}): void {
  const query = `query-${params.ref}`;
  const citation = {
    sourceType: 'web',
    ref: params.ref,
    index: 1,
    url: params.url,
    docTitle: `title-${params.ref}`,
    snippet: `snippet-${params.ref}`,
  } as const;
  const toolCallId = `call-${params.ref}`;
  const runId = 'run-reader';
  params.db
    .prepare(
      `
    INSERT INTO conversation_ui_messages (
      message_id, conversation_id, turn_id, role, message_type, sort_seq, timestamp,
      content, attachments_json, payload_json, merge_key, presentation, run_id
    ) VALUES (?, ?, ?, 'assistant', 'tool_calls', ?, ?, ?, NULL, ?, ?, NULL, ?)
  `
    )
    .run(
      conversationMessageIdFromToolIdentity(runId, toolCallId),
      params.conversationId,
      params.turnId,
      params.sortSeq,
      params.sortSeq * 100,
      'web search observation',
      JSON.stringify({
        tool_call_id: toolCallId,
        tool_name: 'web_search',
        status: 'success',
        phase: 'complete',
        args: { query, top_k: 10 },
        data: {
          query,
          resultCount: 1,
          citations: { query, searchMode: 'web', citations: [citation] },
          evidence_store: { bundle_id: `bundle-${params.ref}` },
          cacheStatus: 'miss',
        },
        started_at: params.sortSeq * 100 - 10,
        completed_at: params.sortSeq * 100,
      }),
      `tool:${params.ref}`,
      runId
    );
  const event = createToolOutputEvent(
    params.messageId,
    params.conversationId,
    params.turnId,
    'web_search',
    toolCallId,
    {
      status: 'success',
      observation: 'web search observation',
      data: {
        query,
        resultCount: 1,
        citations: { query, searchMode: 'web', citations: [citation] },
        evidence_store: { bundle_id: `bundle-${params.ref}` },
        cacheStatus: 'miss',
      },
    },
    {
      timestamp: params.sortSeq * 100,
      run_id: RunIdSchema.parse(runId),
      lane: 'foreground',
      visibility: 'conversation',
    }
  );
  new SqliteConversationCitationFactIndex(params.db).projectMainToolOutput(event, runId);
}

function seedSubrunParentToolMessage(
  db: Database.Database,
  conversationId: string,
  toolCallId: string,
  sortSeq: number
): void {
  db.prepare(
    `
    INSERT INTO conversation_ui_messages (
      message_id, conversation_id, turn_id, role, message_type, sort_seq, timestamp,
      content, attachments_json, payload_json, merge_key, presentation, run_id
    ) VALUES (?, ?, 'turn-parent', 'assistant', 'tool_calls', ?, ?, ?, NULL, ?, ?, NULL, 'run-reader')
  `
  ).run(
    conversationMessageIdFromToolIdentity('run-reader', toolCallId),
    conversationId,
    sortSeq,
    sortSeq * 100,
    'subrun completed',
    JSON.stringify({
      tool_call_id: toolCallId,
      tool_name: 'subagent',
      status: 'success',
      phase: 'complete',
      data: { status: 'completed' },
      started_at: sortSeq * 100 - 10,
      completed_at: sortSeq * 100,
    }),
    `tool:${toolCallId}`
  );
}

function seedMessages(db: Database.Database, conversationId: string): void {
  seedMessage(db, conversationId, {
    messageId: 'm1',
    sortSeq: 1,
    messageType: 'user_input',
    content: 'first user message',
  });
  seedMessage(db, conversationId, { messageId: 'm2', sortSeq: 2 });
  seedMessage(db, conversationId, {
    messageId: 'm3',
    sortSeq: 3,
    messageType: 'user_input',
    content: 'second user message',
  });
  seedMessage(db, conversationId, { messageId: 'm4', sortSeq: 4 });
  seedMessage(db, conversationId, {
    messageId: 'm5-hidden',
    sortSeq: 5,
    presentation: 'hidden',
  });
  seedMessage(db, conversationId, { messageId: 'm6', sortSeq: 6 });
}

describe('sqlite UI messages reader', () => {
  it('按目标 run 读取 final_answer，不使用会话最后一条回答猜结果', () => {
    const db = createDb();
    const conversationId = 'conv-reader-run-result';
    seedConversation(db, conversationId);
    seedProjectionState(db, conversationId, 'ready', 3);
    seedMessage(db, conversationId, {
      messageId: 'answer-target',
      sortSeq: 1,
      runId: 'run-target',
    });
    seedMessage(db, conversationId, {
      messageId: 'answer-later-other-run',
      sortSeq: 2,
      runId: 'run-other',
    });

    expect(readRunFinalAnswer(db, conversationId, 'run-target')).toMatchObject({
      status: 'ready',
      message: { message_id: 'answer-target', run_id: 'run-target' },
    });
    expect(readRunFinalAnswer(db, conversationId, 'run-missing')).toEqual({
      status: 'ready',
      conversation_id: conversationId,
      message: null,
    });
    db.close();
  });

  it('reads tail/before/after windows in old-to-new order and skips hidden rows', () => {
    const db = createDb();
    const conversationId = 'conv-reader-window';
    seedConversation(db, conversationId);
    seedProjectionState(db, conversationId, 'ready', 11);
    seedMessages(db, conversationId);

    const tail = readTail(db, conversationId, 3);
    expect(tail).toMatchObject({
      status: 'ready',
      conversation_id: conversationId,
      has_more_before: true,
      has_more_after: false,
      prev_cursor: 3,
      next_cursor: 6,
      revision: 11,
    });
    expect(tail.status === 'ready' ? tail.messages.map(message => message.message_id) : []).toEqual(
      ['m3', 'm4', 'm6']
    );

    const before = readBefore(db, conversationId, 6, 2);
    expect(before).toMatchObject({
      status: 'ready',
      has_more_before: true,
      has_more_after: true,
      prev_cursor: 3,
      next_cursor: 4,
    });
    expect(
      before.status === 'ready' ? before.messages.map(message => message.message_id) : []
    ).toEqual(['m3', 'm4']);

    const after = readAfter(db, conversationId, 2, 2);
    expect(after).toMatchObject({
      status: 'ready',
      has_more_before: true,
      has_more_after: true,
      prev_cursor: 3,
      next_cursor: 4,
    });
    expect(
      after.status === 'ready' ? after.messages.map(message => message.message_id) : []
    ).toEqual(['m3', 'm4']);

    db.close();
  });

  it('窗口只返回答案行时仍携带 main 与 child tool 的引用依赖闭包', () => {
    const db = createDb();
    const conversationId = 'conv-reader-citation-closure';
    seedConversation(db, conversationId);
    seedProjectionState(db, conversationId, 'ready', 9);
    seedWebSearchToolMessage({
      db,
      conversationId,
      messageId: 'main-search',
      turnId: 'turn-main-source',
      sortSeq: 1,
      ref: 'Ab3Def',
      url: 'https://example.com/main',
    });
    seedSubrunParentToolMessage(db, conversationId, 'parent-call', 2);

    const childQuery = 'child query';
    const childTrace = createSubRunTraceEvent(
      'subrun-citation-trace',
      conversationId,
      'turn-child-source',
      'parent-call',
      'subrun-citation',
      'tool_output',
      {
        source_event_id: 'child-web-search-output',
        timestamp: 200,
        run_id: RunIdSchema.parse('run-reader'),
        tool_name: 'web_search',
        tool_call_id: ToolCallIdSchema.parse('child-web-call'),
        status: 'success',
        output: {
          data: {
            query: childQuery,
            resultCount: 1,
            citations: {
              query: childQuery,
              searchMode: 'web',
              citations: [
                {
                  sourceType: 'web',
                  ref: 'Gh4Jkm',
                  index: 1,
                  url: 'https://example.com/child',
                  docTitle: 'child title',
                  snippet: 'child snippet',
                },
              ],
            },
            evidence_store: { bundle_id: 'bundle-child' },
            cacheStatus: 'miss',
          },
          observation: 'child search observation',
        },
      }
    );
    const nestedQuery = 'nested child query';
    const nestedChildTrace = createSubRunTraceEvent(
      'nested-subrun-citation-trace',
      conversationId,
      'turn-nested-source',
      'nested-parent-call',
      'nested-subrun-citation',
      'tool_output',
      {
        source_event_id: 'nested-child-web-search-output',
        timestamp: 250,
        run_id: RunIdSchema.parse('run-child'),
        subrun_parent_id: 'subrun-citation',
        tool_name: 'web_search',
        tool_call_id: ToolCallIdSchema.parse('nested-child-web-call'),
        status: 'success',
        output: {
          data: {
            query: nestedQuery,
            resultCount: 1,
            citations: {
              query: nestedQuery,
              searchMode: 'web',
              citations: [
                {
                  sourceType: 'web',
                  ref: 'Lm6Tuv',
                  index: 1,
                  url: 'https://example.com/nested-child',
                  docTitle: 'nested child title',
                  snippet: 'nested child snippet',
                },
              ],
            },
            evidence_store: { bundle_id: 'bundle-nested-child' },
            cacheStatus: 'miss',
          },
          observation: 'nested child search observation',
        },
      }
    );
    const subrunProjector = new SqliteSubrunTraceHistoryProjector(db);
    subrunProjector.project(childTrace);
    subrunProjector.project(nestedChildTrace);
    seedMessage(db, conversationId, {
      messageId: 'answer-window',
      turnId: 'turn-answer',
      sortSeq: 3,
      content: 'main [@Ab3Def] child [@Gh4Jkm] nested [@Lm6Tuv] missing [@Np5Qrs]',
    });

    const result = readTail(db, conversationId, 1);
    if (result.status !== 'ready') throw new Error('Expected ready citation window');
    expect(result.revision).toBe(11);
    expect(result.messages.map(message => message.message_id)).toEqual(['answer-window']);
    expect(result.citation_dependencies['answer-window']).toEqual({
      citations: [
        expect.objectContaining({ ref: 'Ab3Def', url: 'https://example.com/main' }),
        expect.objectContaining({ ref: 'Gh4Jkm', url: 'https://example.com/child' }),
        expect.objectContaining({ ref: 'Lm6Tuv', url: 'https://example.com/nested-child' }),
      ],
      unresolved_refs: ['Np5Qrs'],
    });
    db.close();
  });

  it('不会让答案之后才出现的 citation 反向改变历史消息含义', () => {
    const db = createDb();
    const conversationId = 'conv-reader-citation-as-of-message';
    seedConversation(db, conversationId);
    seedProjectionState(db, conversationId, 'ready', 3);
    seedMessage(db, conversationId, {
      messageId: 'answer-before-source',
      turnId: 'turn-same-scope',
      sortSeq: 1,
      content: 'future ref [@Ab3Def]',
    });
    seedWebSearchToolMessage({
      db,
      conversationId,
      messageId: 'future-search',
      turnId: 'turn-same-scope',
      sortSeq: 2,
      ref: 'Ab3Def',
      url: 'https://example.com/future',
    });

    const result = readAround(db, conversationId, 'answer-before-source', 1);
    if (result.status !== 'ready') throw new Error('Expected ready citation window');
    expect(result.citation_dependencies['answer-before-source']).toEqual({
      citations: [],
      unresolved_refs: ['Ab3Def'],
    });
    db.close();
  });

  it('returns ordered durable attachments from the explicit projection column', () => {
    const db = createDb();
    const conversationId = 'conv-reader-attachments';
    const attachments: readonly ConversationAttachmentRef[] = [
      {
        id: 'attachment-reader',
        kind: 'image',
        assetId: 'asset-reader',
        mediaType: 'image/png',
        byteLength: 128,
        width: 16,
        height: 8,
        sha256: 'c'.repeat(64),
        fileName: 'reader.png',
      },
    ];
    seedConversation(db, conversationId);
    seedProjectionState(db, conversationId, 'ready', 1);
    seedMessage(db, conversationId, {
      messageId: 'message-reader-attachments',
      sortSeq: 1,
      messageType: 'user_input',
      attachments,
    });

    const result = readTail(db, conversationId, 10);
    expect(result.status === 'ready' ? result.messages[0]?.attachments : undefined).toEqual(
      attachments
    );
    db.close();
  });

  it('reads around an anchor and reports missing anchors explicitly', () => {
    const db = createDb();
    const conversationId = 'conv-reader-around';
    seedConversation(db, conversationId);
    seedProjectionState(db, conversationId, 'ready', 3);
    seedMessages(db, conversationId);

    const around = readAround(db, conversationId, 'm3', 3);
    expect(around).toMatchObject({
      status: 'ready',
      has_more_before: true,
      has_more_after: true,
      prev_cursor: 2,
      next_cursor: 4,
    });
    expect(
      around.status === 'ready' ? around.messages.map(message => message.message_id) : []
    ).toEqual(['m2', 'm3', 'm4']);

    expect(readAround(db, conversationId, 'missing', 3)).toEqual({
      status: 'anchor-not-found',
      conversation_id: conversationId,
      anchor_message_id: 'missing',
    });

    db.close();
  });

  it('按运行换窗时取该运行最后一条可见消息作锚点，收起过程行时仍能回到那一轮', () => {
    const db = createDb();
    const conversationId = 'conv-reader-around-run';
    seedConversation(db, conversationId);
    seedProjectionState(db, conversationId, 'ready', 4);
    const setPayload = (messageId: string, payload: unknown): void => {
      db.prepare('UPDATE conversation_ui_messages SET payload_json = ? WHERE message_id = ?')
        .run(JSON.stringify(payload), messageId);
    };
    seedMessage(db, conversationId, {
      messageId: 'user-early', sortSeq: 1, messageType: 'user_input', content: '早期问题', runId: 'run-early',
    });
    setPayload('user-early', { agent_work: { duration_ms: 900, ended_at: 300, outcome: 'completed' } });
    seedMessage(db, conversationId, {
      messageId: 'say-early', sortSeq: 2, messageType: 'tool_preamble', runId: 'run-early',
    });
    setPayload('say-early', {
      answer_id: 'say-early', is_complete: true, completion_reason: 'tool_call', first_token_at: 200,
    });
    seedMessage(db, conversationId, {
      messageId: 'tool-early', sortSeq: 3, messageType: 'tool_calls', runId: 'run-early',
    });
    setPayload('tool-early', {
      tool_call_id: 'call-tool-early', tool_name: 'shell', status: 'success', phase: 'complete',
      data: { ok: true }, started_at: 290, completed_at: 300,
    });
    seedMessage(db, conversationId, {
      messageId: 'answer-early', sortSeq: 4, content: '早期回答', runId: 'run-early',
    });
    // 隐藏行不是“可见消息”，不能抢走锚点。
    seedMessage(db, conversationId, {
      messageId: 'hidden-early', sortSeq: 5, presentation: 'hidden', runId: 'run-early',
    });
    seedMessage(db, conversationId, {
      messageId: 'hidden-only', sortSeq: 6, presentation: 'hidden', runId: 'run-hidden',
    });
    for (let turn = 1; turn <= 60; turn += 1) {
      const seq = 10 + turn * 2;
      seedMessage(db, conversationId, {
        messageId: `user-later-${turn}`, sortSeq: seq, messageType: 'user_input', content: `问题 ${turn}`, runId: `run-later-${turn}`,
      });
      seedMessage(db, conversationId, {
        messageId: `answer-later-${turn}`, sortSeq: seq + 1, content: `回答 ${turn}`, runId: `run-later-${turn}`,
      });
    }

    const around = readAround(db, conversationId, { runId: 'run-early' }, 6);
    if (around.status !== 'ready') throw new Error('expected ready around window');
    expect(around.messages.map(message => message.message_id)).toEqual([
      'say-early', 'tool-early', 'answer-early', 'user-later-1', 'answer-later-1', 'user-later-2',
    ]);
    expect(around.has_more_before).toBe(true);
    expect(around.has_more_after).toBe(true);

    const scope = { fullTurnIds: [], keptToolNames: [] };
    const collapsed = readAround(db, conversationId, { runId: 'run-early' }, 6, scope);
    if (collapsed.status !== 'ready') throw new Error('expected ready collapsed around window');
    expect(collapsed.messages.map(message => message.message_id)).toEqual([
      'user-early', 'answer-early', 'user-later-1', 'answer-later-1', 'user-later-2',
    ]);
    expect(collapsed.foldable_turn_ids).toEqual(['user-early']);

    expect(readAround(db, conversationId, { runId: 'run-missing' }, 6, scope)).toEqual({
      status: 'anchor-not-found',
      conversation_id: conversationId,
      run_id: 'run-missing',
    });
    expect(readAround(db, conversationId, { runId: 'run-hidden' }, 6)).toEqual({
      status: 'anchor-not-found',
      conversation_id: conversationId,
      run_id: 'run-hidden',
    });
    db.close();
  });

  it('returns ready empty windows and preparing state without inventing rows', () => {
    const db = createDb();
    const readyConversationId = 'conv-reader-empty';
    const pendingConversationId = 'conv-reader-pending';
    seedConversation(db, readyConversationId);
    seedProjectionState(db, readyConversationId, 'ready', 9);
    seedConversation(db, pendingConversationId);
    seedProjectionState(db, pendingConversationId, 'pending', 2);

    expect(readTail(db, readyConversationId, 80)).toEqual({
      status: 'ready',
      conversation_id: readyConversationId,
      messages: [],
      leading_turn: null, foldable_turn_ids: [],
      citation_dependencies: {},
      has_more_before: false,
      has_more_after: false,
      revision: 9,
    });
    expect(readTail(db, pendingConversationId, 80)).toEqual({
      status: 'preparing',
      conversation_id: pendingConversationId,
    });

    db.close();
  });

  it('builds turn index from visible user messages with real projection revision', () => {
    const db = createDb();
    const conversationId = 'conv-reader-turns';
    seedConversation(db, conversationId);
    seedProjectionState(db, conversationId, 'ready', 21);
    seedMessage(db, conversationId, {
      messageId: 'user-1',
      sortSeq: 1,
      messageType: 'user_input',
      content: 'a'.repeat(121),
    });
    seedMessage(db, conversationId, { messageId: 'answer-1', sortSeq: 2 });
    seedMessage(db, conversationId, {
      messageId: 'user-hidden',
      sortSeq: 3,
      messageType: 'user_input',
      content: 'hidden',
      presentation: 'hidden',
    });
    seedMessage(db, conversationId, {
      messageId: 'user-2',
      sortSeq: 4,
      messageType: 'user_input',
      content: 'second',
    });

    expect(readTurnIndex(db, conversationId)).toEqual({
      status: 'ready',
      conversation_id: conversationId,
      revision: 21,
      turns: [
        {
          visual_turn_id: 'visual_turn_user-1',
          ordinal: 1,
          summary: 'a'.repeat(120),
          anchor_message_id: 'user-1',
          sort_seq: 1,
        },
        {
          visual_turn_id: 'visual_turn_user-2',
          ordinal: 2,
          summary: 'second',
          anchor_message_id: 'user-2',
          sort_seq: 4,
        },
      ],
    });

    db.close();
  });

  it('按 parent + subrun 读取紧凑历史，并且不保存实时 chunk 或兄弟 subrun', () => {
    const db = createDb();
    const conversationId = 'conv-reader-subrun';
    seedConversation(db, conversationId);
    seedProjectionState(db, conversationId, 'ready', 5);
    const projector = new SqliteSubrunTraceHistoryProjector(db);

    const first = createSubRunTraceEvent(
      'subrun-event-1',
      conversationId,
      'turn-subrun',
      'parent-call',
      'subrun-a',
      'tool_call_decision',
      {
        source_event_id: 'child-process-1',
        timestamp: 10,
        tool_calls: [
          {
            tool_name: 'child_tool',
            tool_call_id: ToolCallIdSchema.parse('child-call-1'),
            args: {},
          },
        ],
      }
    );
    const second = createSubRunTraceEvent(
      'subrun-event-2',
      conversationId,
      'turn-subrun',
      'parent-call',
      'subrun-a',
      'tool_output',
      {
        source_event_id: 'child-output-1',
        timestamp: 11,
        tool_name: 'child_tool',
        tool_call_id: ToolCallIdSchema.parse('child-call-1'),
        status: 'success',
        output: 'step 2',
      }
    );
    const noisyDelta = createSubRunTraceEvent(
      'subrun-event-delta',
      conversationId,
      'turn-subrun',
      'parent-call',
      'subrun-a',
      'thought_delta',
      { source_event_id: 'child-thought-delta', timestamp: 12, delta: 'typing noise' }
    );
    const sibling = createSubRunTraceEvent(
      'subrun-event-other-parent',
      conversationId,
      'turn-subrun',
      'parent-call',
      'subrun-b',
      'tool_output',
      {
        source_event_id: 'sibling-child-output',
        timestamp: 13,
        tool_name: 'sibling_tool',
        tool_call_id: ToolCallIdSchema.parse('sibling-call'),
        status: 'success',
        output: 'sibling',
      }
    );

    for (const event of [first, second, noisyDelta, sibling]) projector.project(event);

    expect(
      db.prepare("SELECT COUNT(*) AS count FROM events WHERE type = 'subrun_trace'").get()
    ).toEqual({ count: 0 });
    expect(db.prepare('SELECT COUNT(*) AS count FROM subrun_trace_items').get()).toEqual({
      count: 3,
    });

    const result = readSubrunTrace(db, conversationId, 'parent-call', 'subrun-a', {
      kinds: ['tool_call_decision', 'tool_output'],
      limit: 1,
    });
    expect(result).toMatchObject({
      status: 'ready',
      conversation_id: conversationId,
      parent_tool_call_id: 'parent-call',
      subrun_id: 'subrun-a',
    });
    expect(
      result.status === 'ready' ? result.events.map(event => event.source_event_id) : []
    ).toEqual(['child-process-1']);
    expect(result.status === 'ready' ? result.next_cursor : null).toEqual(expect.any(Number));

    const nextCursor = result.status === 'ready' ? result.next_cursor : null;
    if (nextCursor === null) {
      throw new Error('expected cursor for second subrun trace page');
    }
    const secondPage = readSubrunTrace(db, conversationId, 'parent-call', 'subrun-a', {
      kinds: ['tool_call_decision', 'tool_output'],
      limit: 1,
      cursor: nextCursor,
    });
    expect(
      secondPage.status === 'ready' ? secondPage.events.map(event => event.source_event_id) : []
    ).toEqual(['child-output-1']);
    expect(secondPage.status === 'ready' ? secondPage.next_cursor : 'not-ready').toBeNull();

    const siblingResult = readSubrunTrace(db, conversationId, 'parent-call', 'subrun-b');
    expect(
      siblingResult.status === 'ready'
        ? siblingResult.events.map(event => event.source_event_id)
        : []
    ).toEqual(['sibling-child-output']);

    db.close();
  });
});


describe('current window conditional refresh', () => {
  it('keeps the first visible anchor when a following tail exceeds the window budget', () => {
    const db = createDb();
    try {
      seedConversation(db, 'bounded');
      seedProjectionState(db, 'bounded', 'ready', 2);
      for (let index = 1; index <= 322; index++) {
        seedMessage(db, 'bounded', { messageId: `message-${index}`, sortSeq: index });
      }
      const result = readWindowRefresh(db, 'bounded', {
        known_revision: 1, first_sort_seq: 2, last_sort_seq: 81, follow_tail: true,
      });
      expect(result).toMatchObject({ status: 'ready', revision: 2, has_more_before: true, has_more_after: true, prev_cursor: 2, next_cursor: 321 });
      if (result.status !== 'ready') throw new Error('Expected bounded window');
      expect(result.messages).toHaveLength(320);
      expect(result.messages[0].message_id).toBe('message-2');
      expect(readWindowRefresh(db, 'bounded', {
        known_revision: 2, first_sort_seq: 2, last_sort_seq: 321, follow_tail: false,
      })).toEqual({ status: 'unchanged', conversation_id: 'bounded', revision: 2 });
    } finally { db.close(); }
  });

  it('reads revision, rows and pagination from one SQLite snapshot while another connection commits', () => {
    const directory = mkdtempSync(join(tmpdir(), 'linnya-window-refresh-'));
    const path = join(directory, 'history.sqlite');
    const db = createDb(path);
    db.pragma('journal_mode = WAL');
    const writer = new Database(path);
    seedConversation(db, 'snapshot');
    seedProjectionState(db, 'snapshot', 'ready', 1);
    seedMessage(db, 'snapshot', { messageId: 'message', sortSeq: 1, content: 'old' });
    const prepare = db.prepare.bind(db);
    let committed = false;
    const hook = vi.spyOn(db, 'prepare').mockImplementation(sql => {
      if (!committed && sql.includes('FROM conversation_ui_messages')) {
        committed = true;
        writer.transaction(() => {
          writer.prepare("UPDATE conversation_ui_projection_state SET revision = 2 WHERE conversation_id = 'snapshot'").run();
          writer.prepare("UPDATE conversation_ui_messages SET content = 'new' WHERE message_id = 'message'").run();
          seedMessage(writer, 'snapshot', { messageId: 'later', sortSeq: 2 });
        })();
      }
      return prepare(sql);
    });
    try {
      const query = { known_revision: 0, first_sort_seq: 1, last_sort_seq: 1, follow_tail: true };
      const before = readWindowRefresh(db, 'snapshot', query);
      expect(committed).toBe(true);
      expect(before).toMatchObject({ status: 'ready', revision: 1, has_more_after: false, messages: [{ content: 'old' }] });
      const after = readWindowRefresh(db, 'snapshot', { ...query, known_revision: 1 });
      expect(after).toMatchObject({ status: 'ready', revision: 2, messages: [{ content: 'new' }, { message_id: 'later' }] });
    } finally {
      hook.mockRestore(); writer.close(); db.close(); rmSync(directory, { recursive: true });
    }
  });
});


describe('窗口之前最近的一轮', () => {
  it('长运行只读尾部时带回这一轮的用户消息身份与结算，插话不算新一轮', () => {
    const db = createDb();
    try {
      seedConversation(db, 'long-run');
      seedProjectionState(db, 'long-run', 'ready', 1);
      const setPayload = (messageId: string, payload: unknown): void => {
        db.prepare('UPDATE conversation_ui_messages SET payload_json = ? WHERE message_id = ?')
          .run(JSON.stringify(payload), messageId);
      };
      // 第一轮：一问一答。第二轮：外部 Agent 发起的长运行，中途有一条插话，最后正常结束。
      seedMessage(db, 'long-run', { messageId: 'user-1', sortSeq: 1, messageType: 'user_input' });
      seedMessage(db, 'long-run', { messageId: 'answer-1', sortSeq: 2 });
      seedMessage(db, 'long-run', { messageId: 'user-2', sortSeq: 3, messageType: 'user_input' });
      const agentWork = { duration_ms: 2_125_054, ended_at: 9_000, outcome: 'completed' };
      setPayload('user-2', { agent_work: agentWork });
      for (let index = 4; index <= 223; index += 1) {
        if (index !== 120) seedMessage(db, 'long-run', { messageId: `step-${index}`, sortSeq: index });
      }
      seedMessage(db, 'long-run', { messageId: 'steer', sortSeq: 120, messageType: 'user_input' });
      setPayload('steer', { delivery: 'mid_run' });

      const tail = readTail(db, 'long-run', 80);
      if (tail.status !== 'ready') throw new Error('expected ready window');
      expect(tail.messages.some(message => message.message_type === 'user_input')).toBe(false);
      expect(tail.leading_turn).toEqual({ root_message_id: 'user-2', agent_work: agentWork });
      // 往前翻到插话所在的一页：这一页开头仍属于第二轮，不是“插话开启的一轮”。
      const middle = readBefore(db, 'long-run', 144, 80);
      if (middle.status !== 'ready') throw new Error('expected ready window');
      expect(middle.messages.some(message => message.message_id === 'steer')).toBe(true);
      expect(middle.leading_turn).toEqual({ root_message_id: 'user-2', agent_work: agentWork });
      // 窗口正好从第二轮的用户消息开始：它之前最近的一轮是第一轮，那一轮没有结算。
      const fromRoot = readAfter(db, 'long-run', 2, 80);
      if (fromRoot.status !== 'ready') throw new Error('expected ready window');
      expect(fromRoot.leading_turn).toEqual({ root_message_id: 'user-1' });
      // 从会话开头开始的窗口之前没有任何一轮。
      const head = readBefore(db, 'long-run', 3, 80);
      if (head.status !== 'ready') throw new Error('expected ready window');
      expect(head.leading_turn).toBeNull();
    } finally {
      db.close();
    }
  });
});

describe('按收起的轮次读取窗口', () => {
  /**
   * 三轮：一问一答；一轮 400 步的长运行（中途一条插话、一张生成的图片），正常结束；一轮被用户停止的运行。
   * 返回长运行的结算。
   */
  function seedLongConversation(db: Database.Database, conversationId: string): { duration_ms: number; ended_at: number; outcome: string } {
    seedConversation(db, conversationId);
    seedProjectionState(db, conversationId, 'ready', 1);
    const setPayload = (messageId: string, payload: unknown): void => {
      db.prepare('UPDATE conversation_ui_messages SET payload_json = ? WHERE message_id = ?')
        .run(JSON.stringify(payload), messageId);
    };
    const seedNarration = (messageId: string, sortSeq: number): void => {
      seedMessage(db, conversationId, { messageId, sortSeq, messageType: 'tool_preamble' });
      setPayload(messageId, {
        answer_id: messageId, is_complete: true, completion_reason: 'tool_call', first_token_at: sortSeq * 100,
      });
    };
    const seedTool = (messageId: string, sortSeq: number, toolName: string): void => {
      seedMessage(db, conversationId, { messageId, sortSeq, messageType: 'tool_calls' });
      setPayload(messageId, {
        tool_call_id: `call-${messageId}`, tool_name: toolName, status: 'success', phase: 'complete',
        data: { ok: true }, started_at: sortSeq * 100 - 10, completed_at: sortSeq * 100,
      });
    };
    seedMessage(db, conversationId, { messageId: 'user-1', sortSeq: 1, messageType: 'user_input' });
    seedMessage(db, conversationId, { messageId: 'answer-1', sortSeq: 2 });
    setPayload('user-1', { agent_work: { duration_ms: 900, ended_at: 300, outcome: 'completed' } });

    seedMessage(db, conversationId, { messageId: 'user-2', sortSeq: 3, messageType: 'user_input' });
    const agentWork = { duration_ms: 2_125_054, ended_at: 9_000, outcome: 'completed' };
    setPayload('user-2', { agent_work: agentWork });
    for (let step = 0; step < 200; step += 1) {
      const seq = 4 + step * 2;
      seedNarration(`say-${step}`, seq);
      if (step === 60) {
        seedMessage(db, conversationId, { messageId: 'steer', sortSeq: seq + 1, messageType: 'user_input' });
        setPayload('steer', { delivery: 'mid_run' });
      } else {
        seedTool(`tool-${step}`, seq + 1, step === 150 ? 'generate_image' : 'shell');
      }
    }
    seedMessage(db, conversationId, { messageId: 'answer-2', sortSeq: 404 });

    seedMessage(db, conversationId, { messageId: 'user-3', sortSeq: 405, messageType: 'user_input' });
    setPayload('user-3', { agent_work: { duration_ms: 4_000, ended_at: 9_900, outcome: 'cancelled' } });
    seedNarration('say-stopped', 406);
    seedTool('tool-stopped', 407, 'shell');
    return agentWork;
  }

  const ids = (result: ReturnType<typeof readTail>): string[] => {
    if (result.status !== 'ready') throw new Error('expected ready window');
    return result.messages.map(message => message.message_id);
  };
  const ready = (result: ReturnType<typeof readTail>) => {
    if (result.status !== 'ready') throw new Error('expected ready window');
    return result;
  };

  it('400 步的一轮收起后，窗口里是完整的一问一答、插话和交付成果；没结束的一轮原样返回', () => {
    const db = createDb();
    try {
      seedLongConversation(db, 'long');
      const scope = { fullTurnIds: [], keptToolNames: ['generate_image'] };

      const tail = ready(readTail(db, 'long', 80, scope));
      expect(ids(tail)).toEqual([
        'user-1', 'answer-1',
        'user-2', 'steer', 'tool-150', 'answer-2',
        'user-3', 'say-stopped', 'tool-stopped',
      ]);
      // 第一轮没有过程可收，不算收起；第三轮被停止，不收。
      expect(tail.foldable_turn_ids).toEqual(['user-2']);
      expect(tail.has_more_before).toBe(false);
      expect(tail.has_more_after).toBe(false);
      expect(tail.leading_turn).toBeNull();

      // 不声明收起（CLI、其他读取方）时照旧返回全部行。
      const plain = ready(readTail(db, 'long', 80));
      expect(plain.messages).toHaveLength(80);
      expect(plain.foldable_turn_ids).toEqual([]);
      expect(plain.has_more_before).toBe(true);
    } finally {
      db.close();
    }
  });

  it('用户点开的那一轮完整读取，窗口放不下时可以继续往后翻', () => {
    const db = createDb();
    try {
      const agentWork = seedLongConversation(db, 'long');
      const expanded = { fullTurnIds: ['user-2'], keptToolNames: ['generate_image'] };

      // 点开后界面按当前窗口的第一行重读：从第一轮开始，长运行的过程行进入窗口，装满为止。
      const refreshed = readWindowRefresh(db, 'long', {
        known_revision: 1, first_sort_seq: 1, last_sort_seq: 407, follow_tail: true, scope_changed: true,
      }, expanded);
      if (refreshed.status !== 'ready') throw new Error('expected ready window');
      expect(refreshed.messages).toHaveLength(320);
      expect(refreshed.messages.slice(0, 4).map(message => message.message_id))
        .toEqual(['user-1', 'answer-1', 'user-2', 'say-0']);
      // 点开的这一轮仍然标为可收起：窗口装不到它的最终回答，界面靠这个保留“已工作”那一行。
      expect(refreshed.foldable_turn_ids).toEqual(['user-2']);
      expect(refreshed.has_more_after).toBe(true);

      const lastSeq = refreshed.messages[refreshed.messages.length - 1]?.sort_seq ?? 0;
      const rest = ready(readAfter(db, 'long', lastSeq, 200, expanded));
      expect(ids(rest).slice(-5)).toEqual(['tool-199', 'answer-2', 'user-3', 'say-stopped', 'tool-stopped']);
      // 这一页从长运行中段开始，带回它的用户消息身份与结算。
      expect(rest.leading_turn).toEqual({ root_message_id: 'user-2', agent_work: agentWork });
      expect(rest.foldable_turn_ids).toEqual(['user-2']);

      // 对话没有新内容、收起范围也没变时，后台刷新不重读。
      expect(readWindowRefresh(db, 'long', {
        known_revision: 1, first_sort_seq: 1, last_sort_seq: 407, follow_tail: true,
      }, expanded).status).toBe('unchanged');
    } finally {
      db.close();
    }
  });

  it('往前翻页和定位都按看得见的行计数，收起的轮次在窗口开头时仍被标出', () => {
    const db = createDb();
    try {
      const agentWork = seedLongConversation(db, 'long');
      const scope = { fullTurnIds: [], keptToolNames: [] };

      // 只读最后 4 行：窗口从长运行的最终回答开始，它的用户消息在窗口之前。
      const tail = ready(readTail(db, 'long', 4, scope));
      expect(ids(tail)).toEqual(['answer-2', 'user-3', 'say-stopped', 'tool-stopped']);
      expect(tail.has_more_before).toBe(true);
      expect(tail.leading_turn).toEqual({ root_message_id: 'user-2', agent_work: agentWork });
      expect(tail.foldable_turn_ids).toEqual(['user-2']);

      // 再往前一页越过 400 步过程，直接拿到开启这一轮的用户消息和更早的一轮。
      const before = ready(readBefore(db, 'long', 404, 80, scope));
      expect(ids(before)).toEqual(['user-1', 'answer-1', 'user-2', 'steer']);
      expect(before.has_more_before).toBe(false);
      expect(before.foldable_turn_ids).toEqual(['user-2']);

      const around = ready(readAround(db, 'long', 'answer-2', 80, scope));
      expect(ids(around)).toEqual([
        'user-1', 'answer-1', 'user-2', 'steer', 'answer-2', 'user-3', 'say-stopped', 'tool-stopped',
      ]);
    } finally {
      db.close();
    }
  });

  it('系统提醒叫醒的一轮单独收起，窗口从它中段开始时带回它自己的结算', () => {
    const db = createDb();
    try {
      seedLongConversation(db, 'lead');
      const seedNotification = (messageId: string, sortSeq: number, payload: Record<string, unknown>): void => {
        seedMessage(db, 'lead', { messageId, sortSeq, messageType: 'context_injection', content: '' });
        db.prepare("UPDATE conversation_ui_messages SET role = 'system', payload_json = ? WHERE message_id = ?")
          .run(JSON.stringify({
            source: 'host', delivery: 'run_start', fence_kind: 'host-notification',
            summary: { key: 'fixture.reported', params: {} }, ...payload,
          }), messageId);
      };
      const agentWork = { duration_ms: 30_000, ended_at: 12_000, outcome: 'completed' };
      seedNotification('woken', 408, { opens_turn: true, agent_work: agentWork });
      seedMessage(db, 'lead', { messageId: 'woken-tool', sortSeq: 409, messageType: 'tool_calls' });
      db.prepare('UPDATE conversation_ui_messages SET payload_json = ? WHERE message_id = ?').run(JSON.stringify({
        tool_call_id: 'call-woken', tool_name: 'shell', status: 'success', phase: 'complete',
        data: { ok: true }, started_at: 40_890, completed_at: 40_900,
      }), 'woken-tool');
      // 同一轮里顺带送达的提醒不开启新一轮。
      seedNotification('alongside', 410, {});
      seedMessage(db, 'lead', { messageId: 'woken-answer', sortSeq: 411 });

      const scope = { fullTurnIds: [], keptToolNames: [] };
      const tail = ready(readTail(db, 'lead', 80, scope));
      // 前一轮被用户停止，过程照旧全部显示；被叫醒的这一轮只收自己的过程。
      expect(ids(tail).slice(-6)).toEqual([
        'user-3', 'say-stopped', 'tool-stopped', 'woken', 'alongside', 'woken-answer',
      ]);
      expect(tail.foldable_turn_ids).toEqual(['user-2', 'woken']);

      const middle = ready(readTail(db, 'lead', 1, scope));
      expect(ids(middle)).toEqual(['woken-answer']);
      expect(middle.leading_turn).toEqual({ root_message_id: 'woken', agent_work: agentWork });
      expect(middle.foldable_turn_ids).toEqual(['woken']);
    } finally {
      db.close();
    }
  });
});


describe('收起轮次带回帮忙的用户 Agent', () => {
  const scope = { fullTurnIds: [], keptToolNames: [] };

  function setPayload(db: Database.Database, messageId: string, payload: unknown): void {
    db.prepare('UPDATE conversation_ui_messages SET payload_json = ? WHERE message_id = ?')
      .run(JSON.stringify(payload), messageId);
  }

  /** 走真实写入：工具结果会从消息行里拆出去，只留在来源事件上。 */
  function seedTool(
    db: Database.Database,
    conversationId: string,
    messageId: string,
    sortSeq: number,
    toolName: string,
    data: SerializableJsonRecord,
  ): void {
    const runId = `run-${conversationId}`;
    const eventId = `event-${messageId}`;
    db.prepare("INSERT OR IGNORE INTO runs (id, conversation_id, kind, status, start_ts) VALUES (?, ?, 'interactive', 'completed', 1)")
      .run(runId, conversationId);
    db.prepare("INSERT INTO events (id, run_id, type, payload, ts) VALUES (?, ?, 'tool_output', ?, ?)")
      .run(eventId, runId, JSON.stringify({ tool_call_id: `call-${messageId}`, tool_name: toolName, data }), sortSeq * 100);
    writeUiMessageRow(db, {
      messageId, conversationId, runId, turnId: `turn-${messageId}`, role: 'assistant', messageType: 'tool_calls',
      sortSeq, timestamp: sortSeq * 100, content: null, attachments: null, mergeKey: null, presentation: null,
      dataEventId: eventId,
      payload: {
        tool_call_id: `call-${messageId}`, tool_name: toolName, status: 'success', phase: 'complete',
        data, started_at: sortSeq * 100 - 10, completed_at: sortSeq * 100,
      },
    }, 'insert');
  }

  function seedConversationWithAgents(db: Database.Database, conversationId: string): void {
    seedConversation(db, conversationId);
    seedProjectionState(db, conversationId, 'ready', 1);
    seedMessage(db, conversationId, { messageId: 'user-1', sortSeq: 1, messageType: 'user_input' });
    setPayload(db, 'user-1', { agent_work: { duration_ms: 900, ended_at: 300, outcome: 'completed' } });
    seedTool(db, conversationId, 'tool-other', 2, 'shell', { ok: true });
    seedMessage(db, conversationId, { messageId: 'answer-1', sortSeq: 3 });

    seedMessage(db, conversationId, { messageId: 'user-2', sortSeq: 4, messageType: 'user_input' });
    setPayload(db, 'user-2', { agent_work: { duration_ms: 2_000, ended_at: 900, outcome: 'completed' } });
    seedTool(db, conversationId, 'subagent-1', 5, 'subagent', {
      description: '审稿', subagent_type: 'custom_agent', agent: { id: 'custom:review-1', name: '审稿' },
      model_id: 'model-1', subrun_ids: ['sub-1'], status: 'completed', final_answer: '完成', artifacts: [],
    });
    seedTool(db, conversationId, 'subagent-duplicate', 6, 'subagent', {
      description: '再审', subagent_type: 'custom_agent', agent: { id: 'custom:review-1', name: '审稿' },
      model_id: 'model-1', subrun_ids: ['sub-2'], status: 'completed', final_answer: '完成', artifacts: [],
    });
    seedTool(db, conversationId, 'subagent-builtin', 7, 'subagent', {
      description: '内置', subagent_type: 'general', model_id: 'model-1',
      subrun_ids: ['sub-3'], status: 'completed', final_answer: '完成', artifacts: [],
    });
    seedMessage(db, conversationId, { messageId: 'answer-2', sortSeq: 8 });
  }

  it('收起的一轮带回真正派出去的用户 Agent，同一编号只留一次，内置子任务不算', () => {
    const db = createDb();
    try {
      seedConversationWithAgents(db, 'agents');
      const tail = readTail(db, 'agents', 80, scope);
      if (tail.status !== 'ready') throw new Error('expected ready window');
      expect(tail.foldable_turn_ids).toEqual(['user-1', 'user-2']);
      expect(tail.turn_agents).toEqual([
        { root_message_id: 'user-2', agents: [{ agent_id: 'custom:review-1', name: '审稿' }] },
      ]);
    } finally {
      db.close();
    }
  });

  it('没有 Agent 帮忙时不带 turn_agents 字段', () => {
    const db = createDb();
    try {
      seedConversation(db, 'plain');
      seedProjectionState(db, 'plain', 'ready', 1);
      seedMessage(db, 'plain', { messageId: 'user-1', sortSeq: 1, messageType: 'user_input' });
      setPayload(db, 'user-1', { agent_work: { duration_ms: 900, ended_at: 300, outcome: 'completed' } });
      seedTool(db, 'plain', 'tool-1', 2, 'shell', { ok: true });
      seedMessage(db, 'plain', { messageId: 'answer-1', sortSeq: 3 });

      const tail = readTail(db, 'plain', 80, scope);
      if (tail.status !== 'ready') throw new Error('expected ready window');
      expect(tail.foldable_turn_ids).toEqual(['user-1']);
      expect('turn_agents' in tail).toBe(false);
    } finally {
      db.close();
    }
  });

  it('窗口从一轮中段开始时，开头所属的那一轮也带回 Agent', () => {
    const db = createDb();
    try {
      seedConversationWithAgents(db, 'agents');
      const tail = readTail(db, 'agents', 1, scope);
      if (tail.status !== 'ready') throw new Error('expected ready window');
      expect(tail.messages.map(message => message.message_id)).toEqual(['answer-2']);
      expect(tail.leading_turn?.root_message_id).toBe('user-2');
      expect(tail.foldable_turn_ids).toEqual(['user-2']);
      expect(tail.turn_agents).toEqual([
        { root_message_id: 'user-2', agents: [{ agent_id: 'custom:review-1', name: '审稿' }] },
      ]);
    } finally {
      db.close();
    }
  });
});

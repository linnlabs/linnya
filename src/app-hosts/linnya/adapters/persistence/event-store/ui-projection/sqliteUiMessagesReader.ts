import type Database from 'better-sqlite3';
import {
  SubRunTraceKind as SubRunTraceKindSchema,
  type SubRunTraceEvent,
  type SubRunTraceKind,
} from '@linnlabs/linnkit/contracts';
import {
  CONVERSATION_UI_WINDOW_MAX_ROWS,
  type ConversationUiWindowRefreshRange,
  conversationVisualTurnIdFromUserMessageId,
  type ConversationUiMessage,
  type ConversationCompleteVisualTurnId,
  type ConversationUiWindowCollapseScope,
  type ConversationUiWindowLeadingTurn,
  type ConversationUiWindowTurnAgents,
} from '@app/schemas';
import { hasConversationUiProjectionRebuildFailure } from './projectionRebuildFailures';
import { buildWindowRowFilter, TURN_ROOT_SQL, type FoldableTurn, type WindowRowFilter } from './collapsedTurnRows';
import { toUiMessageView, UI_ROWS_WITH_EVENT_SOURCES, type UiMessageSqlRow } from './sqliteUiMessageRow';
import type { DurableSubrunTraceKind } from '../../subrun-trace-history/definitions/subrunTraceHistory';
import { decodeSubrunTraceHistoryEvent } from '../../subrun-trace-history/functions/subrunTraceHistoryPayload';
import {
  readUiMessageCitationDependencies,
  type UiMessageCitationDependencies,
} from './citationDependencies';

// 仅在装配时绑定连接，窗口查询和重建失败检查必须指向同一个工作区。
export function createSqliteUiMessagesReader(db: Database.Database) {
  return {
    readWindowRefresh: readWindowRefresh.bind(null, db),
    readTail: readTail.bind(null, db),
    readBefore: readBefore.bind(null, db),
    readAfter: readAfter.bind(null, db),
    readAround: readAround.bind(null, db),
    readRunFinalAnswer: readRunFinalAnswer.bind(null, db),
    readTurnIndex: readTurnIndex.bind(null, db),
    readSubrunTrace: readSubrunTrace.bind(null, db),
    hasProjectionRebuildFailure: hasConversationUiProjectionRebuildFailure.bind(null, db),
  };
}

type ProjectionStateStatus = 'pending' | 'ready';

interface ProjectionStateSqlRow {
  status: ProjectionStateStatus;
  revision: number;
}

interface AnchorSqlRow {
  message_id: string;
  sort_seq: number;
}

interface ExistsRow {
  exists_flag: number;
}

interface SubrunTraceSqlRow {
  id: number;
  conversation_id: string;
  turn_id: string;
  parent_run_id: string | null;
  parent_tool_call_id: string;
  subrun_id: string;
  subrun_parent_id: string | null;
  source_event_id: string;
  kind: DurableSubrunTraceKind;
  timestamp: number;
  payload_json: string | null;
}

/** Host 仅保留命名风格别名，取值集合由 Linnkit `SubRunTraceKind` 唯一拥有。 */
export type SubrunTraceKind = SubRunTraceKind;

export interface SubrunTraceReadOptions {
  readonly kinds?: readonly SubrunTraceKind[];
  readonly limit?: number;
  readonly cursor?: number;
}

export type UiMessageView = ConversationUiMessage;

export interface UiMessagesWindowReady {
  readonly status: 'ready';
  readonly conversation_id: string;
  readonly messages: readonly UiMessageView[];
  /** 窗口第一行之前最近的一轮；窗口从会话开头开始时为 null。 */
  readonly leading_turn: ConversationUiWindowLeadingTurn | null;
  /** 按收起读取时，与这个窗口有关的被收起轮次（开启它的用户消息 ID）；它们的过程行不在 messages 里。 */
  readonly foldable_turn_ids: readonly string[];
  /** 这些被收起轮次里真正派出去帮忙的用户 Agent；一轮都没有时不带这个字段。 */
  readonly turn_agents?: readonly ConversationUiWindowTurnAgents[];
  readonly citation_dependencies: UiMessageCitationDependencies;
  readonly has_more_before: boolean;
  readonly has_more_after: boolean;
  readonly prev_cursor?: number;
  readonly next_cursor?: number;
  readonly revision: number;
}

export interface UiMessagesPreparing {
  readonly status: 'preparing';
  readonly conversation_id: string;
}

export interface UiMessagesAnchorNotFound {
  readonly status: 'anchor-not-found';
  readonly conversation_id: string;
  readonly anchor_message_id?: string;
  readonly run_id?: string;
}

/** around 的锚点：消息 ID，或按运行定位到该运行在对话中的最后一条可见消息。 */
export type UiMessagesAroundAnchor = string | { readonly runId: string };

export type UiMessagesWindowResult =
  | UiMessagesWindowReady
  | UiMessagesPreparing
  | UiMessagesAnchorNotFound;

export type RunFinalAnswerResult =
  | {
      readonly status: 'ready';
      readonly conversation_id: string;
      readonly message: Extract<ConversationUiMessage, { message_type: 'final_answer' }> | null;
    }
  | {
      readonly status: 'preparing';
      readonly conversation_id: string;
    };

export interface ConversationTurnIndexItem {
  readonly visual_turn_id: ConversationCompleteVisualTurnId;
  readonly ordinal: number;
  readonly summary: string;
  readonly anchor_message_id: string;
  readonly sort_seq: number;
}

export type ConversationTurnIndexResult =
  | {
      readonly status: 'ready';
      readonly conversation_id: string;
      readonly turns: readonly ConversationTurnIndexItem[];
      readonly revision: number;
    }
  | UiMessagesPreparing;

export type SubrunTraceResult =
  | {
      readonly status: 'ready';
      readonly conversation_id: string;
      readonly parent_tool_call_id: string;
      readonly subrun_id: string;
      readonly events: readonly SubRunTraceEvent[];
      readonly next_cursor: number | null;
      readonly revision: number;
    }
  | UiMessagesPreparing;

export type UiMessagesRefreshResult = UiMessagesWindowResult | {
  readonly status: 'unchanged';
  readonly conversation_id: string;
  readonly revision: number;
};

/** 先比较正式 revision；变化时只读取当前窗口，不以新 tail 替换用户正在浏览的历史。 */
export function readWindowRefresh(
  db: Database.Database,
  conversationId: string,
  query: ConversationUiWindowRefreshRange,
  scope?: ConversationUiWindowCollapseScope,
): UiMessagesRefreshResult {
  // revision、行与分页/citation 元数据必须来自同一读取快照，不能混合并发 writer 的代次。
  return db.transaction((): UiMessagesRefreshResult => {
    const state = readReadyProjectionState(db, conversationId);
    if (!state) return { status: 'preparing', conversation_id: conversationId };
    if (state.revision === query.known_revision && !query.scope_changed) {
      return { status: 'unchanged', conversation_id: conversationId, revision: state.revision };
    }
    const filter = buildWindowRowFilter(db, conversationId, scope);
    // 保留窗口首行；到达容量上限后交回正式分页，不能在后台裁掉用户的阅读锚点。
    const rows = db.prepare<unknown[], UiMessageSqlRow>(`
      SELECT * FROM ${UI_ROWS_WITH_EVENT_SOURCES}
      WHERE conversation_id = ? AND ${filter.sql}
        AND sort_seq >= ? AND (? OR sort_seq <= ?)
      ORDER BY sort_seq ASC LIMIT ?
    `).all(
      conversationId, ...filter.params, query.first_sort_seq, query.follow_tail ? 1 : 0,
      query.last_sort_seq, CONVERSATION_UI_WINDOW_MAX_ROWS,
    );
    return buildWindowResult(db, conversationId, state.revision, rows, filter);
  }).deferred();
}

export function readTail(
  db: Database.Database,
  conversationId: string,
  limit: number,
  scope?: ConversationUiWindowCollapseScope,
): UiMessagesWindowResult {
  const state = readReadyProjectionState(db, conversationId);
  if (!state) {
    return { status: 'preparing', conversation_id: conversationId };
  }
  const filter = buildWindowRowFilter(db, conversationId, scope);

  const rows = db
    .prepare<unknown[], UiMessageSqlRow>(`
      SELECT *
      FROM ${UI_ROWS_WITH_EVENT_SOURCES}
      WHERE conversation_id = ?
        AND ${filter.sql}
      ORDER BY sort_seq DESC
      LIMIT ?
    `)
    .all(conversationId, ...filter.params, limit)
    .reverse();

  return buildWindowResult(db, conversationId, state.revision, rows, filter);
}

export function readBefore(
  db: Database.Database,
  conversationId: string,
  cursor: number,
  limit: number,
  scope?: ConversationUiWindowCollapseScope,
): UiMessagesWindowResult {
  const state = readReadyProjectionState(db, conversationId);
  if (!state) {
    return { status: 'preparing', conversation_id: conversationId };
  }
  const filter = buildWindowRowFilter(db, conversationId, scope);

  const rows = db
    .prepare<unknown[], UiMessageSqlRow>(`
      SELECT *
      FROM ${UI_ROWS_WITH_EVENT_SOURCES}
      WHERE conversation_id = ?
        AND ${filter.sql}
        AND sort_seq < ?
      ORDER BY sort_seq DESC
      LIMIT ?
    `)
    .all(conversationId, ...filter.params, cursor, limit)
    .reverse();

  return buildWindowResult(db, conversationId, state.revision, rows, filter);
}

export function readAfter(
  db: Database.Database,
  conversationId: string,
  cursor: number,
  limit: number,
  scope?: ConversationUiWindowCollapseScope,
): UiMessagesWindowResult {
  const state = readReadyProjectionState(db, conversationId);
  if (!state) {
    return { status: 'preparing', conversation_id: conversationId };
  }
  const filter = buildWindowRowFilter(db, conversationId, scope);

  const rows = db
    .prepare<unknown[], UiMessageSqlRow>(`
      SELECT *
      FROM ${UI_ROWS_WITH_EVENT_SOURCES}
      WHERE conversation_id = ?
        AND ${filter.sql}
        AND sort_seq > ?
      ORDER BY sort_seq ASC
      LIMIT ?
    `)
    .all(conversationId, ...filter.params, cursor, limit);

  return buildWindowResult(db, conversationId, state.revision, rows, filter);
}

/**
 * 按正式 run 归属读取最终回答，禁止用“会话最后一条 assistant 消息”猜结果。
 */
export function readRunFinalAnswer(
  db: Database.Database,
  conversationId: string,
  runId: string,
): RunFinalAnswerResult {
  const state = readReadyProjectionState(db, conversationId);
  if (!state) {
    return { status: 'preparing', conversation_id: conversationId };
  }

  const row = db
    .prepare<unknown[], UiMessageSqlRow>(`
      SELECT *
      FROM ${UI_ROWS_WITH_EVENT_SOURCES}
      WHERE conversation_id = ?
        AND run_id = ?
        AND message_type = 'final_answer'
        AND ${VISIBLE_ROW_SQL}
      ORDER BY sort_seq DESC
      LIMIT 1
    `)
    .get(conversationId, runId);
  if (!row) {
    return { status: 'ready', conversation_id: conversationId, message: null };
  }

  const message = toUiMessageView(row);
  if (message.message_type !== 'final_answer') {
    throw new Error(`Run ${runId} final answer query returned ${message.message_type}`);
  }
  return { status: 'ready', conversation_id: conversationId, message };
}

export function readAround(
  db: Database.Database,
  conversationId: string,
  anchor: UiMessagesAroundAnchor,
  limit: number,
  scope?: ConversationUiWindowCollapseScope,
): UiMessagesWindowResult {
  // 锚点解析与窗口行必须来自同一个读取快照，不能混合并发 writer 的代次。
  return db.transaction((): UiMessagesWindowResult => {
    const state = readReadyProjectionState(db, conversationId);
    if (!state) {
      return { status: 'preparing', conversation_id: conversationId };
    }

    const anchorRowIdentity = typeof anchor === 'string'
      ? db
        .prepare<unknown[], AnchorSqlRow>(`
          SELECT message_id, sort_seq
          FROM conversation_ui_messages
          WHERE conversation_id = ?
            AND message_id = ?
            AND ${VISIBLE_ROW_SQL}
          LIMIT 1
        `)
        .get(conversationId, anchor)
      : db
        .prepare<unknown[], AnchorSqlRow>(`
          SELECT message_id, sort_seq
          FROM conversation_ui_messages
          WHERE conversation_id = ?
            AND run_id = ?
            AND ${VISIBLE_ROW_SQL}
          ORDER BY sort_seq DESC
          LIMIT 1
        `)
        .get(conversationId, anchor.runId);

    if (!anchorRowIdentity) {
      return {
        status: 'anchor-not-found',
        conversation_id: conversationId,
        ...(typeof anchor === 'string' ? { anchor_message_id: anchor } : { run_id: anchor.runId }),
      };
    }

    const filter = buildWindowRowFilter(db, conversationId, scope);
    const beforeLimit = Math.floor((limit - 1) / 2);
    const afterLimit = limit - 1 - beforeLimit;
    const beforeRows = db
      .prepare<unknown[], UiMessageSqlRow>(`
        SELECT *
        FROM ${UI_ROWS_WITH_EVENT_SOURCES}
        WHERE conversation_id = ?
          AND ${filter.sql}
          AND sort_seq < ?
        ORDER BY sort_seq DESC
        LIMIT ?
      `)
      .all(conversationId, ...filter.params, anchorRowIdentity.sort_seq, beforeLimit)
      .reverse();
    const anchorRow = db
      .prepare<unknown[], UiMessageSqlRow>(`
        SELECT *
        FROM ${UI_ROWS_WITH_EVENT_SOURCES}
        WHERE conversation_id = ? AND message_id = ?
        LIMIT 1
      `)
      .get(conversationId, anchorRowIdentity.message_id);
    const afterRows = db
      .prepare<unknown[], UiMessageSqlRow>(`
        SELECT *
        FROM ${UI_ROWS_WITH_EVENT_SOURCES}
        WHERE conversation_id = ?
          AND ${filter.sql}
          AND sort_seq > ?
        ORDER BY sort_seq ASC
        LIMIT ?
      `)
      .all(conversationId, ...filter.params, anchorRowIdentity.sort_seq, afterLimit);

    return buildWindowResult(
      db,
      conversationId,
      state.revision,
      anchorRow ? [...beforeRows, anchorRow, ...afterRows] : [...beforeRows, ...afterRows],
      filter,
    );
  }).deferred();
}

export function readTurnIndex(
  db: Database.Database,
  conversationId: string,
): ConversationTurnIndexResult {
  const state = readReadyProjectionState(db, conversationId);
  if (!state) {
    return { status: 'preparing', conversation_id: conversationId };
  }

  const rows = db
    .prepare<unknown[], UiMessageSqlRow>(`
      SELECT *
      FROM ${UI_ROWS_WITH_EVENT_SOURCES}
      WHERE conversation_id = ?
        AND ${VISIBLE_ROW_SQL}
        AND message_type = 'user_input'
      ORDER BY sort_seq ASC
    `)
    .all(conversationId);

  return {
    status: 'ready',
    conversation_id: conversationId,
    turns: rows.map((row, index) => ({
      // `/turns` 输出的是 Linnya UI 身份，不是表中保存的 Runtime turn_id。
      // 必须与 Renderer live fallback 调用同一 owner，禁止在此处手拼命名空间。
      visual_turn_id: conversationVisualTurnIdFromUserMessageId(row.message_id),
      ordinal: index + 1,
      summary: truncateSummary(row.content ?? '', 120),
      anchor_message_id: row.message_id,
      sort_seq: row.sort_seq,
    })),
    revision: state.revision,
  };
}

export function readSubrunTrace(
  db: Database.Database,
  conversationId: string,
  parentToolCallId: string,
  subrunId: string,
  options: SubrunTraceReadOptions = {},
): SubrunTraceResult {
  const state = readReadyProjectionState(db, conversationId);
  if (!state) {
    return { status: 'preparing', conversation_id: conversationId };
  }

  const requestedKinds = normalizeSubrunTraceKinds(options.kinds);
  const limit = normalizeSubrunTraceLimit(options.limit);
  const kindSql = requestedKinds
    ? `AND i.kind IN (${requestedKinds.map(() => '?').join(',')})`
    : '';
  const cursorSql = typeof options.cursor === 'number' ? 'AND i.id > ?' : '';
  const params: unknown[] = [
    conversationId,
    parentToolCallId,
    subrunId,
    ...(requestedKinds ?? []),
  ];
  if (typeof options.cursor === 'number') {
    params.push(options.cursor);
  }
  params.push(limit + 1);

  const rows = db
    .prepare<unknown[], SubrunTraceSqlRow>(`
      SELECT
        i.id,
        r.conversation_id,
        r.turn_id,
        r.parent_run_id,
        r.parent_tool_call_id,
        r.subrun_id,
        r.subrun_parent_id,
        i.source_event_id,
        i.kind,
        i.timestamp,
        i.payload_json
      FROM subrun_trace_history_items i
      JOIN subrun_trace_runs r ON r.subrun_id = i.subrun_id
      WHERE r.conversation_id = ?
        AND r.parent_tool_call_id = ?
        AND r.subrun_id = ?
        ${kindSql}
        ${cursorSql}
      ORDER BY i.id ASC
      LIMIT ?
    `)
    .all(...params);

  const pageRows = rows.slice(0, limit);
  const overflowRow = rows[limit];
  const lastPageRow = pageRows[pageRows.length - 1];

  return {
    status: 'ready',
    conversation_id: conversationId,
    parent_tool_call_id: parentToolCallId,
    subrun_id: subrunId,
    events: pageRows.map(row => decodeSubrunTraceHistoryEvent({
      itemId: row.id,
      conversationId: row.conversation_id,
      turnId: row.turn_id,
      parentRunId: row.parent_run_id,
      parentToolCallId: row.parent_tool_call_id,
      subrunId: row.subrun_id,
      subrunParentId: row.subrun_parent_id,
      sourceEventId: row.source_event_id,
      kind: row.kind,
      timestamp: row.timestamp,
      payloadJson: row.payload_json,
    })),
    next_cursor: overflowRow && lastPageRow ? lastPageRow.id : null,
    revision: lastPageRow?.id ?? state.revision,
  };
}

const VISIBLE_ROW_SQL = "(presentation IS NULL OR presentation != 'hidden')";

function normalizeSubrunTraceKinds(
  kinds: readonly SubrunTraceKind[] | undefined,
): readonly SubrunTraceKind[] | undefined {
  if (kinds === undefined) {
    return undefined;
  }
  if (kinds.length === 0) {
    throw new Error('[SQLiteUiMessagesReader] subrun trace kinds must not be empty');
  }
  return [...new Set(kinds.map((kind) => SubRunTraceKindSchema.parse(kind)))];
}

function normalizeSubrunTraceLimit(limit: number | undefined): number {
  if (!Number.isFinite(limit) || limit === undefined) {
    return 2000;
  }
  return Math.min(Math.max(Math.trunc(limit), 1), 2000);
}

function readReadyProjectionState(
  db: Database.Database,
  conversationId: string,
): ProjectionStateSqlRow | null {
  const state = db
    .prepare<unknown[], ProjectionStateSqlRow>(`
      SELECT status, revision
      FROM conversation_ui_projection_state
      WHERE conversation_id = ?
      LIMIT 1
    `)
    .get(conversationId);
  return state?.status === 'ready' ? state : null;
}

function buildWindowResult(
  db: Database.Database,
  conversationId: string,
  revision: number,
  rows: readonly UiMessageSqlRow[],
  filter: WindowRowFilter,
): UiMessagesWindowReady {
  const messages = rows.map(toUiMessageView);
  const firstSortSeq = messages[0]?.sort_seq;
  const lastSortSeq = messages[messages.length - 1]?.sort_seq;
  const leadingTurn = typeof firstSortSeq === 'number'
    ? readLeadingTurn(db, conversationId, firstSortSeq)
    : null;

  // 只算与这个窗口有关的：开启它的消息在窗口里的轮次，以及窗口开头所属的那一轮。
  const foldableTurns = filter.foldableTurns.filter(turn => (
    turn.rootMessageId === leadingTurn?.root_message_id
    || (typeof firstSortSeq === 'number' && typeof lastSortSeq === 'number'
      && turn.afterSeq >= firstSortSeq && turn.afterSeq <= lastSortSeq)
  ));
  const turnAgents = readTurnAgents(db, conversationId, foldableTurns);
  return {
    status: 'ready',
    conversation_id: conversationId,
    messages,
    leading_turn: leadingTurn,
    foldable_turn_ids: foldableTurns.map(turn => turn.rootMessageId),
    ...(turnAgents.length > 0 ? { turn_agents: turnAgents } : {}),
    citation_dependencies: readUiMessageCitationDependencies(db, conversationId, messages),
    has_more_before: typeof firstSortSeq === 'number'
      ? hasVisibleRowsBefore(db, conversationId, firstSortSeq, filter)
      : false,
    has_more_after: typeof lastSortSeq === 'number'
      ? hasVisibleRowsAfter(db, conversationId, lastSortSeq, filter)
      : false,
    ...(typeof firstSortSeq === 'number' ? { prev_cursor: firstSortSeq } : {}),
    ...(typeof lastSortSeq === 'number' ? { next_cursor: lastSortSeq } : {}),
    revision,
  };
}

interface SubagentAgentSqlRow {
  sort_seq: number;
  agent_id: string;
  agent_name: string;
}

/**
 * 一次查出这些轮次里真正派出去的用户 Agent，按轮次区间归属并按出现顺序去重。
 * 工具结果不存在消息行里，只在它的来源事件上（写入时由 writeUiMessageRow 拆开），所以要按 data_event_id 去取。
 */
function readTurnAgents(
  db: Database.Database,
  conversationId: string,
  turns: readonly FoldableTurn[],
): readonly ConversationUiWindowTurnAgents[] {
  if (turns.length === 0) return [];
  const rangeSql = turns.map(() => '(m.sort_seq > ? AND m.sort_seq < ?)').join(' OR ');
  const rows = db.prepare<unknown[], SubagentAgentSqlRow>(`
    SELECT m.sort_seq,
      e.payload ->> '$.data.agent.id' AS agent_id,
      e.payload ->> '$.data.agent.name' AS agent_name
    FROM conversation_ui_messages m
    JOIN events e ON e.id = m.data_event_id AND e.run_id = m.run_id AND e.type = 'tool_output'
    WHERE m.conversation_id = ? AND (m.presentation IS NULL OR m.presentation != 'hidden')
      AND m.message_type = 'tool_calls'
      AND m.payload_json ->> '$.tool_name' = 'subagent'
      AND e.payload ->> '$.data.agent.id' IS NOT NULL
      AND (${rangeSql})
    ORDER BY m.sort_seq ASC
  `).all(
    conversationId,
    ...turns.flatMap(turn => [turn.afterSeq, turn.beforeSeq]),
  );
  return turns.flatMap(turn => {
    const agents = new Map<string, ConversationUiWindowTurnAgents['agents'][number]>();
    for (const row of rows) {
      if (row.sort_seq <= turn.afterSeq || row.sort_seq >= turn.beforeSeq || agents.has(row.agent_id)) continue;
      agents.set(row.agent_id, { agent_id: row.agent_id, name: row.agent_name });
    }
    return agents.size > 0 ? [{ root_message_id: turn.rootMessageId, agents: [...agents.values()] }] : [];
  });
}

/**
 * 窗口从一轮中段开始时，这一轮的结算写在窗口外开启它的那条消息上。只读那一条，不为它扩大窗口。
 */
function readLeadingTurn(
  db: Database.Database,
  conversationId: string,
  firstSortSeq: number,
): ConversationUiWindowLeadingTurn | null {
  const row = db.prepare<unknown[], UiMessageSqlRow>(`
    SELECT * FROM ${UI_ROWS_WITH_EVENT_SOURCES}
    WHERE conversation_id = ? AND ${VISIBLE_ROW_SQL} AND ${TURN_ROOT_SQL} AND sort_seq < ?
    ORDER BY sort_seq DESC LIMIT 1
  `).get(conversationId, firstSortSeq);
  if (!row) return null;
  const message = toUiMessageView(row);
  if (message.message_type !== 'user_input' && message.message_type !== 'context_injection') {
    throw new Error('[SQLiteUiMessagesReader] leading turn query returned a row that cannot open a turn');
  }
  return {
    root_message_id: message.message_id,
    ...(message.payload?.agent_work ? { agent_work: message.payload.agent_work } : {}),
  };
}

function hasVisibleRowsBefore(
  db: Database.Database,
  conversationId: string,
  sortSeq: number,
  filter: WindowRowFilter,
): boolean {
  const row = db
    .prepare<unknown[], ExistsRow>(`
      SELECT 1 AS exists_flag
      FROM conversation_ui_messages
      WHERE conversation_id = ?
        AND ${filter.sql}
        AND sort_seq < ?
      LIMIT 1
    `)
    .get(conversationId, ...filter.params, sortSeq);
  return Boolean(row);
}

function hasVisibleRowsAfter(
  db: Database.Database,
  conversationId: string,
  sortSeq: number,
  filter: WindowRowFilter,
): boolean {
  const row = db
    .prepare<unknown[], ExistsRow>(`
      SELECT 1 AS exists_flag
      FROM conversation_ui_messages
      WHERE conversation_id = ?
        AND ${filter.sql}
        AND sort_seq > ?
      LIMIT 1
    `)
    .get(conversationId, ...filter.params, sortSeq);
  return Boolean(row);
}

function truncateSummary(content: string, maxLength: number): string {
  return content.length <= maxLength ? content : content.slice(0, maxLength);
}

import type Database from 'better-sqlite3';
import type { ConversationUiWindowCollapseScope } from '@app/schemas';

/** 一轮被收起时不进窗口的行类型；工具调用另按工具名判断是否是交付成果。 */
const PROCESS_MESSAGE_TYPES = ['thought', 'tool_preamble', 'partial_answer', 'execution_notice', 'history_summary'];

const VISIBLE_ROW_SQL = "(presentation IS NULL OR presentation != 'hidden')";

/**
 * 开启一轮的消息：用户消息（运行中途的插话不算），或叫醒一次运行的系统提醒。
 * 与界面的 isTurnRootMessage 是同一口径，改一处要改两处。
 */
export const TURN_ROOT_SQL = `message_type IN ('user_input', 'context_injection') AND (
  (message_type = 'user_input' AND json_extract(payload_json, '$.delivery') IS NULL)
  OR (message_type = 'context_injection' AND json_extract(payload_json, '$.opens_turn') = 1)
)`;

interface TurnRootSqlRow {
  message_id: string;
  sort_seq: number;
  outcome: string | null;
}

interface SortSeqRow {
  sort_seq: number;
}

/** 一轮在 sort_seq 上的开区间：开启它的消息之后、开启下一轮的消息之前。 */
interface CollapsedTurn {
  readonly rootMessageId: string;
  readonly afterSeq: number;
  readonly beforeSeq: number;
}

/** 窗口查询用的行过滤条件。`sql` 里的每个 `?` 依次对应 `params`。 */
export interface WindowRowFilter {
  readonly sql: string;
  readonly params: readonly unknown[];
  /**
   * 符合收起条件的轮次（开启它的消息 ID → 它的 sort_seq），包括界面要求完整读取的那些：
   * 界面靠它知道一轮可以收起，即使这一轮的最终回答或过程行不在当前窗口里。
   */
  readonly foldableTurns: ReadonlyMap<string, number>;
}

const UNFILTERED: WindowRowFilter = { sql: VISIBLE_ROW_SQL, params: [], foldableTurns: new Map() };

/**
 * 算出哪些轮次被收起，并给出跳过其中过程行的过滤条件。
 *
 * 轮次的划分和收起条件与界面的折叠投影是同一口径：一轮从开启它的消息到开启下一轮的消息，
 * 结算为 completed、有内容不为空的最终回答、并且有过程可收。界面声明要完整读取的轮次照样算可收起，只是不跳过它的行。
 * 开启轮次的消息和最终回答每轮各一条，数量远少于过程行，所以先把它们读出来在这里划分，
 * 窗口查询只带一组数字区间。
 */
export function buildWindowRowFilter(
  db: Database.Database,
  conversationId: string,
  scope: ConversationUiWindowCollapseScope | undefined,
): WindowRowFilter {
  if (!scope) return UNFILTERED;

  const roots = db.prepare<unknown[], TurnRootSqlRow>(`
    SELECT message_id, sort_seq, json_extract(payload_json, '$.agent_work.outcome') AS outcome
    FROM conversation_ui_messages
    WHERE conversation_id = ? AND ${VISIBLE_ROW_SQL} AND ${TURN_ROOT_SQL}
    ORDER BY sort_seq ASC
  `).all(conversationId);
  const answerSeqs = db.prepare<unknown[], SortSeqRow>(`
    SELECT sort_seq FROM conversation_ui_messages
    WHERE conversation_id = ? AND ${VISIBLE_ROW_SQL} AND message_type = 'final_answer'
      AND content IS NOT NULL AND trim(content) != ''
    ORDER BY sort_seq ASC
  `).all(conversationId).map(row => row.sort_seq);

  const processRow = buildProcessRowPredicate(scope.keptToolNames);
  const hasProcessRow = db.prepare<unknown[], SortSeqRow>(`
    SELECT sort_seq FROM conversation_ui_messages
    WHERE conversation_id = ? AND ${VISIBLE_ROW_SQL} AND sort_seq > ? AND sort_seq < ? AND ${processRow.sql}
    LIMIT 1
  `);
  const fullTurnIds = new Set(scope.fullTurnIds);
  const foldable: CollapsedTurn[] = [];
  roots.forEach((root, index) => {
    if (root.outcome !== 'completed') return;
    const beforeSeq = roots[index + 1]?.sort_seq ?? Number.MAX_SAFE_INTEGER;
    if (!answerSeqs.some(seq => seq > root.sort_seq && seq < beforeSeq)) return;
    if (!hasProcessRow.get(conversationId, root.sort_seq, beforeSeq, ...processRow.params)) return;
    foldable.push({ rootMessageId: root.message_id, afterSeq: root.sort_seq, beforeSeq });
  });
  const foldableTurns = new Map(foldable.map(turn => [turn.rootMessageId, turn.afterSeq] as const));
  const collapsed = foldable.filter(turn => !fullTurnIds.has(turn.rootMessageId));
  if (collapsed.length === 0) return { ...UNFILTERED, foldableTurns };

  // 相邻的收起轮次并成一个区间：夹在中间的用户消息和系统提醒本来就不是过程行。
  // 历史轮次通常整段都是收起的，这样对话再长，条件里也只有少数几个区间。
  const merged: { afterSeq: number; beforeSeq: number }[] = [];
  for (const turn of collapsed) {
    const last = merged[merged.length - 1];
    if (last && last.beforeSeq === turn.afterSeq) last.beforeSeq = turn.beforeSeq;
    else merged.push({ afterSeq: turn.afterSeq, beforeSeq: turn.beforeSeq });
  }
  // 区间端点是本函数从库里读出的整数，直接写进 SQL；工具名来自请求，走参数绑定。
  const ranges = merged.map(range => `(sort_seq > ${range.afterSeq} AND sort_seq < ${range.beforeSeq})`).join(' OR ');
  return {
    sql: `${VISIBLE_ROW_SQL} AND NOT (${processRow.sql} AND (${ranges}))`,
    params: processRow.params,
    foldableTurns,
  };
}

function buildProcessRowPredicate(keptToolNames: readonly string[]): { sql: string; params: readonly unknown[] } {
  const types = PROCESS_MESSAGE_TYPES.map(type => `'${type}'`).join(', ');
  return {
    sql: `(message_type IN (${types}) OR (message_type = 'tool_calls'
      AND json_extract(payload_json, '$.tool_name') NOT IN (SELECT value FROM json_each(?))))`,
    params: [JSON.stringify(keptToolNames)],
  };
}

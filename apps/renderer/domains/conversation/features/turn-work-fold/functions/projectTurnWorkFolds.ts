import type { ConversationAgentWork, ConversationUiWindowLeadingTurn } from '@app/schemas';
import type { BaseMessage, ToolCallMessage } from '../../../types';
import type {
  ConversationMessageVisualRow,
  ConversationTurnWorkFoldAgent,
  ConversationTurnWorkFoldVisualRow,
  ConversationVisualRow,
} from '../../../ui/messageCanvas';
import { isTurnRootUserMessage } from '../../../functions/isTurnRootUserMessage';
import { readConversationMessageRunId } from '../../../functions/readConversationMessageRunId';
import {
  projectTurnWorkFoldAgents,
  summarizeTurnWorkFoldAgents,
} from './projectTurnWorkFoldAgents';

export interface TurnWorkFoldProjectionInput {
  readonly rows: readonly ConversationMessageVisualRow[];
  /**
   * 第一行之前最近的一轮。长运行只加载尾部时，开头那些行属于这一轮，而它的用户消息（结算写在上面）不在行里。
   */
  readonly leadingTurn?: ConversationUiWindowLeadingTurn | null;
  /**
   * 后端按同一口径判定为可收起的轮次。历史窗口按收起读取，一轮的过程行或最终回答可能不在行里
   * （收起时过程行不加载；点开一轮几百步的运行时窗口装不到它的最终回答），这时以它为准。
   */
  readonly foldableTurnIds?: ReadonlySet<string>;
  /** 后端随窗口带回的每轮帮忙 Agent；有就用它，没有（刚跑完还没重载）才从行里推。 */
  readonly turnAgents?: ReadonlyMap<string, readonly ConversationTurnWorkFoldAgent[]>;
  /** 仍在进行（含等回答、已暂停）的运行；它们的轮次保持透明，不折叠。 */
  readonly busyRunIds: ReadonlySet<string>;
  readonly isExpanded: (rootUserMessageId: string) => boolean;
  /** 工具结果本身是交付给用户的成果（例如生成的图片），折叠时留在外面。 */
  readonly isDeliverableTool: (message: ToolCallMessage) => boolean;
  readonly foldRowEstimatedHeight: number;
  /** 上一次的结果；内容没变的行原样复用，避免流式输出时整屏行组件重渲染。 */
  readonly previousRows?: ReadonlyMap<string, ConversationVisualRow>;
}

/** 一轮在当前行里的那一段。用户消息可能在窗口之外，这时只有身份与结算，没有那一行。 */
interface TurnSpan {
  readonly rootUserMessageId: string;
  readonly agentWork: ConversationAgentWork | undefined;
  readonly root: ConversationMessageVisualRow | null;
  readonly rest: readonly ConversationMessageVisualRow[];
}

/**
 * 终态折叠投影：一轮（从用户消息到下一条用户消息，运行中途的插话不算新一轮）结束且有最终回答时，
 * 把本轮的思考、叙述与工具调用收成一行“已工作 x 分 x 秒”。展开时原样显示全部行。
 *
 * 不折叠：仍在进行的运行、失败或停止的运行（结算结果不是 completed，或没有最终回答）、
 * 没有结算时长的历史轮次、没有过程可收的轮次。插话、最终回答和交付成果始终留在外面。
 */
export function projectTurnWorkFolds(input: TurnWorkFoldProjectionInput): ConversationVisualRow[] {
  const output: ConversationVisualRow[] = [];
  const firstRootIndex = input.rows.findIndex(isRootUserRow);
  let index = firstRootIndex < 0 ? input.rows.length : firstRootIndex;
  // 第一条用户消息之前的行属于窗口外那条用户消息开启的一轮；不知道是哪一轮时原样输出。
  const leadingRows = input.rows.slice(0, index);
  if (input.leadingTurn) {
    appendSpan(output, {
      rootUserMessageId: input.leadingTurn.user_message_id,
      agentWork: input.leadingTurn.agent_work,
      root: null,
      rest: leadingRows,
    }, input);
  } else {
    output.push(...leadingRows);
  }
  while (index < input.rows.length) {
    const root = input.rows[index];
    if (!root || root.payload.type !== 'user_input') break;
    let end = index + 1;
    while (end < input.rows.length) {
      const next = input.rows[end];
      if (!next || isRootUserRow(next)) break;
      end += 1;
    }
    appendSpan(output, {
      rootUserMessageId: root.payload.id,
      agentWork: root.payload.metadata?.agent_work,
      root,
      rest: input.rows.slice(index + 1, end),
    }, input);
    index = end;
  }
  return settleTurnBoundaries(output, input.previousRows);
}

function appendSpan(
  output: ConversationVisualRow[],
  span: TurnSpan,
  input: TurnWorkFoldProjectionInput,
): void {
  const rows = span.root ? [span.root, ...span.rest] : span.rest;
  const durationMs = resolveFoldableDuration(span, input);
  const hidden = span.rest.filter(row => isProcessRow(row.payload, input.isDeliverableTool));
  // 折叠行沿用本轮的轮次身份：用户消息在行里取它的，否则取本轮在行里的第一行。
  const anchor = span.root ?? span.rest[0];
  // 过程行可能没有加载（后端按收起读取时跳过了），这时由后端告知这一轮确实有过程。
  const hasProcess = hidden.length > 0 || input.foldableTurnIds?.has(span.rootUserMessageId) === true;
  if (durationMs === null || !hasProcess || !anchor) {
    output.push(...rows);
    return;
  }
  const expanded = input.isExpanded(span.rootUserMessageId);
  const backendAgents = input.turnAgents?.get(span.rootUserMessageId);
  const agentSummary = backendAgents
    ? summarizeTurnWorkFoldAgents(backendAgents)
    : projectTurnWorkFoldAgents(rows.map(row => row.payload));
  const fold: ConversationTurnWorkFoldVisualRow = {
    key: `work-fold_${span.rootUserMessageId}`,
    kind: 'turn-work-fold',
    // 折叠行跟在用户消息后面，属于同一视觉轮次；时间线导航与行间距都按这一轮计算。
    estimatedHeight: input.foldRowEstimatedHeight,
    visualTurnId: anchor.visualTurnId,
    turnContext: anchor.turnContext,
    isTurnStart: false,
    isTurnEnd: false,
    bounded: false,
    fold: {
      rootUserMessageId: span.rootUserMessageId,
      durationMs,
      expanded,
      agents: agentSummary.visible,
      agentCount: agentSummary.totalCount,
    },
  };
  if (span.root) output.push(span.root);
  output.push(fold);
  const hiddenKeys = new Set(hidden.map(row => row.key));
  for (const row of span.rest) {
    if (expanded || !hiddenKeys.has(row.key)) output.push(row);
  }
}

function isRootUserRow(row: ConversationMessageVisualRow): boolean {
  return isTurnRootUserMessage(row.payload);
}

/** 只有正常结束、有最终回答、已经结算出时长的轮次才折叠；返回 null 表示保持原样。 */
function resolveFoldableDuration(span: TurnSpan, input: TurnWorkFoldProjectionInput): number | null {
  const agentWork = span.agentWork;
  // agent_work 是运行结算事实；没有它就不知道这一轮是否正常结束，也写不出时长。
  if (!agentWork || agentWork.outcome !== 'completed') return null;
  const rows = span.root ? [span.root, ...span.rest] : span.rest;
  const busy = rows.some(row => {
    const runId = readConversationMessageRunId(row.payload);
    return runId !== null && input.busyRunIds.has(runId);
  });
  if (busy) return null;
  // 空回答在 visual-row 投影里已被过滤，这里出现的 final_answer 都是真实回答。
  // 后端已判定可收起的轮次不再看行：它的最终回答可能还没加载进窗口。
  if (!input.foldableTurnIds?.has(span.rootUserMessageId)
    && !span.rest.some(row => row.payload.type === 'final_answer')) return null;
  return agentWork.duration_ms;
}

/** 过程 = 思考、叙述、工具调用（交付成果除外）、重试/错误通知与上下文摘要。 */
function isProcessRow(
  message: BaseMessage,
  isDeliverableTool: (message: ToolCallMessage) => boolean,
): boolean {
  switch (message.type) {
    case 'thought':
    case 'tool_preamble':
    case 'partial_answer':
    case 'execution_notice':
    case 'history_summary':
    case 'summarization_progress':
      return true;
    case 'tool_calls':
      return !isDeliverableTool(message);
    case 'user_input':
    case 'final_answer':
    case 'client_notice':
    case 'context_injection':
    case 'command_permission_change':
      return false;
  }
}

/**
 * 隐去的行可能正好是某个视觉轮次的首尾，按最终顺序重算 isTurnStart / isTurnEnd。
 * 标记没变的行返回原对象；变了的行和折叠行与上一次结果逐字段相同时也复用上一次的对象。
 */
function settleTurnBoundaries(
  rows: readonly ConversationVisualRow[],
  previousRows: ReadonlyMap<string, ConversationVisualRow> | undefined,
): ConversationVisualRow[] {
  return rows.map((row, index) => {
    const isTurnStart = index === 0 || rows[index - 1]?.visualTurnId !== row.visualTurnId;
    const isTurnEnd = index === rows.length - 1 || rows[index + 1]?.visualTurnId !== row.visualTurnId;
    const settled = row.isTurnStart === isTurnStart && row.isTurnEnd === isTurnEnd
      ? row
      : { ...row, isTurnStart, isTurnEnd };
    if (settled === row && row.kind === 'message') return row;
    const previous = previousRows?.get(row.key);
    return previous && isSameDerivedRow(previous, settled) ? previous : settled;
  });
}

function isSameDerivedRow(left: ConversationVisualRow, right: ConversationVisualRow): boolean {
  if (
    left.isTurnStart !== right.isTurnStart
    || left.isTurnEnd !== right.isTurnEnd
    || left.visualTurnId !== right.visualTurnId
    || left.turnContext !== right.turnContext
    || left.estimatedHeight !== right.estimatedHeight
  ) {
    return false;
  }
  if (left.kind === 'message' && right.kind === 'message') return left.payload === right.payload;
  if (left.kind === 'turn-work-fold' && right.kind === 'turn-work-fold') {
    return left.fold.rootUserMessageId === right.fold.rootUserMessageId
      && left.fold.durationMs === right.fold.durationMs
      && left.fold.expanded === right.fold.expanded
      && left.fold.agentCount === right.fold.agentCount
      && left.fold.agents.length === right.fold.agents.length
      && left.fold.agents.every((agent, index) => (
        agent.agentId === right.fold.agents[index]?.agentId
        && agent.name === right.fold.agents[index]?.name
      ));
  }
  return false;
}

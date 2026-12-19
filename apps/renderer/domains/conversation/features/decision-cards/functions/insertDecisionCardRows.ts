import type { DecisionCard } from '@app/schemas/conversation-decisions';
import { readConversationMessageRunId } from '../../../functions/readConversationMessageRunId';
import { resolveDecisionCardRunId } from './decisionCardJump';
import type { ConversationDecisionCardsVisualRow, ConversationVisualRow } from '../../../ui/messageCanvas';

/** 首次露出前的占位高度，量到真实高度后由虚拟列表接管。 */
const ESTIMATED_OPEN_CARD_HEIGHT = 360;
const ESTIMATED_CLOSED_CARD_HEIGHT = 96;

/**
 * 把决策卡插到提出它（或转交它）的那次运行的末尾，自成一行。
 *
 * 不挂在最后一条消息的尾部：运行还在继续时最后一行不断更换，卡片会跟着反复重建，
 * 正在写的补充说明会丢焦点和输入法组字。独立一行键不变，新步骤只把它往下推。
 */
export function insertDecisionCardRows(input: {
  readonly rows: readonly ConversationVisualRow[];
  readonly cards: readonly DecisionCard[];
  readonly conversationId: string;
  /** 上一次的结果；内容没变的行原样复用，避免流式输出时整屏重渲染。 */
  readonly previousRows: ReadonlyMap<string, ConversationVisualRow>;
}): readonly ConversationVisualRow[] {
  if (input.cards.length === 0) return input.rows;
  const cardsByRun = new Map<string, DecisionCard[]>();
  for (const card of input.cards) {
    const runId = resolveDecisionCardRunId(card, input.conversationId);
    if (!runId) continue;
    const group = cardsByRun.get(runId);
    if (group) group.push(card);
    else cardsByRun.set(runId, [card]);
  }
  const ends = indexRunEnds(input.rows);
  const runsEndingAt = new Map<number, string[]>();
  for (const runId of cardsByRun.keys()) {
    const index = ends.get(runId);
    // 这次运行不在已加载的窗口里，往前翻到它时再显示。
    if (index === undefined) continue;
    const group = runsEndingAt.get(index);
    if (group) group.push(runId);
    else runsEndingAt.set(index, [runId]);
  }
  if (runsEndingAt.size === 0) return input.rows;

  const reuse = <Row extends ConversationVisualRow>(row: Row): ConversationVisualRow => {
    const previous = input.previousRows.get(row.key);
    return previous && isSameRow(previous, row) ? previous : row;
  };
  return input.rows.flatMap((row, index) => {
    const runIds = runsEndingAt.get(index);
    if (!runIds) return [row];
    const cards = runIds.flatMap(runId => cardsByRun.get(runId) ?? []);
    const cardRow: ConversationDecisionCardsVisualRow = {
      key: `decision-cards_${runIds.join('_')}`,
      kind: 'decision-cards',
      estimatedHeight: cards.reduce((height, card) => (
        height + (card.status === 'open' ? ESTIMATED_OPEN_CARD_HEIGHT : ESTIMATED_CLOSED_CARD_HEIGHT)
      ), 0),
      visualTurnId: row.visualTurnId,
      turnContext: row.turnContext,
      isTurnStart: false,
      isTurnEnd: row.isTurnEnd,
      bounded: false,
      cards,
    };
    return [reuse(row.isTurnEnd ? { ...row, isTurnEnd: false } : row), reuse(cardRow)];
  });
}

/** 从后往前只认每次运行的最后一条消息，插话另起视觉轮次也不会让卡落在前一轮。 */
function indexRunEnds(rows: readonly ConversationVisualRow[]): Map<string, number> {
  const ends = new Map<string, number>();
  let turnEnd = rows.length - 1;
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index];
    // 收起的过程行没有运行身份，也属于同一轮，卡片排在它之后。
    if (row.visualTurnId !== rows[index + 1]?.visualTurnId) turnEnd = index;
    if (row.kind !== 'message') continue;
    const runId = readConversationMessageRunId(row.payload);
    if (runId && !ends.has(runId)) ends.set(runId, turnEnd);
  }
  return ends;
}

function isSameRow(left: ConversationVisualRow, right: ConversationVisualRow): boolean {
  if (left.kind === 'decision-cards' && right.kind === 'decision-cards') {
    return left.isTurnEnd === right.isTurnEnd && left.turnContext === right.turnContext
      && left.cards.length === right.cards.length && left.cards.every((card, index) => card === right.cards[index]);
  }
  if (left.kind === 'message' && right.kind === 'message') {
    return left.payload === right.payload && left.isTurnStart === right.isTurnStart && left.isTurnEnd === right.isTurnEnd
      && left.turnContext === right.turnContext && left.estimatedHeight === right.estimatedHeight && left.bounded === right.bounded;
  }
  return left.kind === 'turn-work-fold' && right.kind === 'turn-work-fold'
    && left.fold === right.fold && left.isTurnEnd === right.isTurnEnd && left.turnContext === right.turnContext;
}

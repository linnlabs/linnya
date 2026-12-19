import { createTimer } from '@linnya/renderer-ui';
import { nextTick, watch, type Ref } from 'vue';
import type { DecisionCard } from '@app/schemas/conversation-decisions';
import type { LoadAroundResult } from '../../../message-window';
import type { ConversationVisualRow } from '../../../ui/messageCanvas';
import {
  findDecisionCardRowIndex,
  isJumpableDecisionCard,
  resolveDecisionCardRunId,
} from '../functions/decisionCardJump';

const DECISION_CARD_ROW_TIMEOUT_MS = 2_000;

export interface LocateDecisionCardInput {
  readonly conversationId: string;
  readonly decisionCardId: string;
  readonly signal: AbortSignal;
  readonly refreshCards: () => Promise<readonly DecisionCard[]>;
  readonly rows: Readonly<Ref<readonly ConversationVisualRow[]>>;
  readonly loadAroundRun: (runId: string, signal: AbortSignal) => Promise<LoadAroundResult>;
  readonly scrollToDecisionCard: (decisionCardId: string, signal: AbortSignal) => Promise<boolean>;
}

/**
 * 定位决策卡：先重读卡片并在当前窗口里找；找不到、且卡存在并可定位时，用卡在这段对话里的运行换一次窗，
 * 等卡片行出现后照旧滚动定位。只换一次；换窗后仍找不到就停在默认位置。
 */
export async function locateDecisionCardInConversation(
  input: LocateDecisionCardInput,
): Promise<boolean> {
  const cards = await input.refreshCards();
  if (input.signal.aborted) return false;
  const targetCard = cards.find(card => card.id === input.decisionCardId);
  if (!targetCard || !isJumpableDecisionCard(targetCard)) return false;
  await nextTick();
  if (input.signal.aborted) return false;
  if (findDecisionCardRowIndex(input.rows.value, input.decisionCardId) < 0) {
    const runId = resolveDecisionCardRunId(targetCard, input.conversationId);
    if (!runId) return false;
    const result = await input.loadAroundRun(runId, input.signal);
    if (input.signal.aborted || result !== 'replaced') return false;
    if (!await waitForDecisionCardRow(input.rows, input.decisionCardId, input.signal)) return false;
  }
  if (input.signal.aborted || findDecisionCardRowIndex(input.rows.value, input.decisionCardId) < 0) {
    return false;
  }
  return input.scrollToDecisionCard(input.decisionCardId, input.signal);
}

function waitForDecisionCardRow(
  rows: Readonly<Ref<readonly ConversationVisualRow[]>>,
  decisionCardId: string,
  signal: AbortSignal,
): Promise<boolean> {
  if (findDecisionCardRowIndex(rows.value, decisionCardId) >= 0) return Promise.resolve(true);
  if (signal.aborted) return Promise.resolve(false);
  return new Promise<boolean>((resolve) => {
    let settled = false;
    let stopWatching = (): void => undefined;
    const timer = createTimer();
    const finish = (ready: boolean): void => {
      if (settled) return;
      settled = true;
      stopWatching();
      timer.cancel();
      signal.removeEventListener('abort', handleAbort);
      resolve(ready);
    };
    const handleAbort = (): void => finish(false);
    stopWatching = watch(
      () => rows.value,
      nextRows => {
        if (findDecisionCardRowIndex(nextRows, decisionCardId) >= 0) finish(true);
      },
      { flush: 'post' },
    );
    timer.start(() => finish(false), DECISION_CARD_ROW_TIMEOUT_MS);
    signal.addEventListener('abort', handleAbort, { once: true });
    if (signal.aborted) handleAbort();
  });
}

import { describe, expect, it } from 'vitest';
import { conversationVisualTurnIdFromUserMessageId } from '@app/schemas';
import type { DecisionCard } from '@app/schemas/conversation-decisions';
import type { ConversationVisualRow } from '../../../ui/messageCanvas';
import {
  DECISION_CARD_SCROLL_TOP_OFFSET_PX,
  findDecisionCardRowIndex,
  isDecisionCardVisibleInViewport,
  isJumpableDecisionCard,
  resolveDecisionCardTargetScrollOffset,
  shouldMoveFocusToDecisionCard,
} from './decisionCardJump';

function createCard(patch: Partial<DecisionCard> = {}): DecisionCard {
  return {
    id: 'dec_1',
    conversation_id: 'conv-1',
    project_id: 'proj-1',
    run_id: 'run-1',
    created_at: 1,
    status: 'open',
    responsible: 'user',
    replaced_by: null,
    forward: null,
    answer: null,
    material_states: [],
    proposal: {
      title: '决定方案',
      change: '修改布局',
      approach: null,
      reason: '需要取舍',
      options: [
        { id: 'a', label: '方案 A', detail: null },
        { id: 'b', label: '方案 B', detail: null },
      ],
      recommended_option_id: 'a',
      meanwhile: null,
      materials: [],
    },
    ...patch,
  };
}

describe('decisionCardJump 纯规则', () => {
  it('只有 open 与 answered 的卡允许定位，withdrawn 与 replaced 不定位', () => {
    expect(isJumpableDecisionCard({ status: 'open' })).toBe(true);
    expect(isJumpableDecisionCard({ status: 'answered' })).toBe(true);
    expect(isJumpableDecisionCard({ status: 'withdrawn' })).toBe(false);
    expect(isJumpableDecisionCard({ status: 'replaced' })).toBe(false);
  });

  it('按卡片 ID 在虚拟行中查找所在行索引', () => {
    const visualTurnId = conversationVisualTurnIdFromUserMessageId('u1');
    const cardA = createCard({ id: 'dec_a' });
    const cardB = createCard({ id: 'dec_b' });
    const rows: ConversationVisualRow[] = [
      {
        key: 'decision-cards_run-1',
        kind: 'decision-cards',
        estimatedHeight: 360,
        visualTurnId,
        turnContext: { id: visualTurnId, userMessageId: 'u1', sourceMessageIds: ['u1'] },
        isTurnStart: false,
        isTurnEnd: true,
        bounded: false,
        cards: [cardA, cardB],
      },
    ];
    expect(findDecisionCardRowIndex(rows, 'dec_a')).toBe(0);
    expect(findDecisionCardRowIndex(rows, 'dec_b')).toBe(0);
    expect(findDecisionCardRowIndex(rows, 'dec_missing')).toBe(-1);
  });

  it('普通卡片须完整落在顶部与底栏上方之间才算已在可视区；超高卡片顶边落在上段即算可见', () => {
    // 可视区 [48, 700]（高 652px）
    expect(isDecisionCardVisibleInViewport({
      cardTop: 64, cardBottom: 424, viewportTop: 48, viewportBottom: 700,
    })).toBe(true);
    // 顶部被裁
    expect(isDecisionCardVisibleInViewport({
      cardTop: 20, cardBottom: 380, viewportTop: 48, viewportBottom: 700,
    })).toBe(false);
    // 底部被输入栏遮住
    expect(isDecisionCardVisibleInViewport({
      cardTop: 500, cardBottom: 860, viewportTop: 48, viewportBottom: 700,
    })).toBe(false);

    // 超高卡片（高 900px > 可视区 652px）：顶边落在可视区上段算可见
    expect(isDecisionCardVisibleInViewport({
      cardTop: 64, cardBottom: 964, viewportTop: 48, viewportBottom: 700,
    })).toBe(true);
    // 超高卡片只露出底部一小截时仍需要向上滚
    expect(isDecisionCardVisibleInViewport({
      cardTop: 520, cardBottom: 1420, viewportTop: 48, viewportBottom: 700,
    })).toBe(false);
  });

  it('计算目标 scrollTop 时保留顶部正常间距，并在 [0, maxScrollTop] 之间钳制', () => {
    expect(resolveDecisionCardTargetScrollOffset({
      scrollTop: 2000,
      scrollHeight: 6000,
      clientHeight: 800,
      viewportTop: 48,
      cardTop: 548,
    })).toBe(2500 - DECISION_CARD_SCROLL_TOP_OFFSET_PX);

    // 接近顶部时钳到 0
    expect(resolveDecisionCardTargetScrollOffset({
      scrollTop: 0,
      scrollHeight: 6000,
      clientHeight: 800,
      viewportTop: 48,
      cardTop: 56,
    })).toBe(0);

    // 接近底部时钳到 maxScrollTop
    expect(resolveDecisionCardTargetScrollOffset({
      scrollTop: 5000,
      scrollHeight: 6000,
      clientHeight: 800,
      viewportTop: 48,
      cardTop: 600,
    })).toBe(5200);
  });

  it('焦点策略：保护正在输入的焦点，同时允许主动点击提示后的聚焦', () => {
    // 焦点不在输入框：可以移
    expect(shouldMoveFocusToDecisionCard({
      activeElementIsTextEntry: false,
      activeElementInsideTargetCard: false,
      activeElementChangedSinceRequest: true,
      userTypedSinceRequest: true,
    })).toBe(true);

    // 焦点已在目标卡内：不打断
    expect(shouldMoveFocusToDecisionCard({
      activeElementIsTextEntry: true,
      activeElementInsideTargetCard: true,
      activeElementChangedSinceRequest: false,
      userTypedSinceRequest: false,
    })).toBe(false);

    // 发起定位后用户又进入输入框或继续打字：不抢焦点
    expect(shouldMoveFocusToDecisionCard({
      activeElementIsTextEntry: true,
      activeElementInsideTargetCard: false,
      activeElementChangedSinceRequest: true,
      userTypedSinceRequest: false,
    })).toBe(false);
    expect(shouldMoveFocusToDecisionCard({
      activeElementIsTextEntry: true,
      activeElementInsideTargetCard: false,
      activeElementChangedSinceRequest: false,
      userTypedSinceRequest: true,
    })).toBe(false);

    // 原本在输入框打字时主动点了应用内提示且之后未继续输入：可以移
    expect(shouldMoveFocusToDecisionCard({
      activeElementIsTextEntry: true,
      activeElementInsideTargetCard: false,
      activeElementChangedSinceRequest: false,
      userTypedSinceRequest: false,
    })).toBe(true);
  });
});

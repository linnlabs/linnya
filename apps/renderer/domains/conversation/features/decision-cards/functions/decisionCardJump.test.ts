import { describe, expect, it } from 'vitest';
import { conversationVisualTurnIdFromUserMessageId } from '@app/schemas';
import type { DecisionCard } from '@app/schemas/conversation-decisions';
import type { ConversationVisualRow } from '../../../ui/messageCanvas';
import {
  DECISION_CARD_SCROLL_TOP_OFFSET_PX,
  findDecisionCardRowIndex,
  isDecisionCardVisibleInViewport,
  isJumpableDecisionCard,
  resolveDecisionCardRunId,
  resolveDecisionCardTargetScrollOffset,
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
    materials_revision: 'initial',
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

  it('卡在这段对话里跟着提出它或转交它的运行', () => {
    const forwarded = createCard({
      conversation_id: 'worker',
      run_id: 'worker-run',
      forward: { conversation_id: 'lead', run_id: 'lead-run', recommendation: '放在主控里', forwarded_at: 2 },
    });
    expect(resolveDecisionCardRunId(createCard(), 'conv-1')).toBe('run-1');
    expect(resolveDecisionCardRunId(forwarded, 'worker')).toBe('worker-run');
    expect(resolveDecisionCardRunId(forwarded, 'lead')).toBe('lead-run');
    expect(resolveDecisionCardRunId(createCard({ conversation_id: 'worker' }), 'other')).toBeNull();
  });

  it('按卡片 ID 在虚拟行中查找所在行索引', () => {
    const visualTurnId = conversationVisualTurnIdFromUserMessageId('u1');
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
        cards: [createCard({ id: 'dec_a' }), createCard({ id: 'dec_b' })],
      },
    ];
    expect(findDecisionCardRowIndex(rows, 'dec_a')).toBe(0);
    expect(findDecisionCardRowIndex(rows, 'dec_b')).toBe(0);
    expect(findDecisionCardRowIndex(rows, 'dec_missing')).toBe(-1);
  });

  it('完整落在可视区（顶边到底栏上方）内算可见，被裁切或高过一屏按目标位计算滚动', () => {
    expect(isDecisionCardVisibleInViewport({
      cardTop: 64, cardBottom: 424, viewportTop: 48, viewportBottom: 700,
    })).toBe(true);
    expect(isDecisionCardVisibleInViewport({
      cardTop: 20, cardBottom: 380, viewportTop: 48, viewportBottom: 700,
    })).toBe(false);
    expect(isDecisionCardVisibleInViewport({
      cardTop: 500, cardBottom: 860, viewportTop: 48, viewportBottom: 700,
    })).toBe(false);
    // 高过一屏的卡不算完整可见，但已停在目标位置时目标滚动量等于当前 scrollTop（滚动量为 0）。
    expect(isDecisionCardVisibleInViewport({
      cardTop: 64, cardBottom: 964, viewportTop: 48, viewportBottom: 700,
    })).toBe(false);
    expect(resolveDecisionCardTargetScrollOffset({
      scrollTop: 2000, scrollHeight: 6000, clientHeight: 800, viewportTop: 48, cardTop: 64,
    })).toBe(2000);
  });

  it('计算目标 scrollTop 时保留顶部正常间距，并在 [0, maxScrollTop] 之间钳制', () => {
    expect(resolveDecisionCardTargetScrollOffset({
      scrollTop: 2000, scrollHeight: 6000, clientHeight: 800, viewportTop: 48, cardTop: 548,
    })).toBe(2500 - DECISION_CARD_SCROLL_TOP_OFFSET_PX);

    expect(resolveDecisionCardTargetScrollOffset({
      scrollTop: 0, scrollHeight: 6000, clientHeight: 800, viewportTop: 48, cardTop: 56,
    })).toBe(0);

    expect(resolveDecisionCardTargetScrollOffset({
      scrollTop: 5000, scrollHeight: 6000, clientHeight: 800, viewportTop: 48, cardTop: 600,
    })).toBe(5200);
  });
});

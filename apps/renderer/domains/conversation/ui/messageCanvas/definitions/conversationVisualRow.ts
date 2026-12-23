import type { BaseMessage } from '../../../types';
import type { ConversationVisualTurnId } from '@app/schemas';
import type { DecisionCard } from '@app/schemas/conversation-decisions';

export interface ConversationVisualTurnContext {
  readonly id: ConversationVisualTurnId;
  readonly userMessageId: string | null;
  readonly sourceMessageIds: readonly string[];
}

interface ConversationVisualRowBase {
  readonly key: string;
  readonly estimatedHeight: number;
  readonly visualTurnId: ConversationVisualTurnId;
  readonly turnContext: ConversationVisualTurnContext;
  readonly isTurnStart: boolean;
  readonly isTurnEnd: boolean;
  readonly bounded: boolean;
}

/** 一条可见消息对应一行；是否虚拟定位由外层 adapter 决定。 */
export interface ConversationMessageVisualRow extends ConversationVisualRowBase {
  readonly kind: 'message';
  readonly role: BaseMessage['role'];
  readonly payload: BaseMessage;
}

export interface ConversationTurnWorkFoldAgent {
  readonly agentId: string | null;
  readonly name: string;
}

/**
 * 终态折叠行：一轮结束且有最终回答后，本轮的思考、叙述与工具调用收成这一行“已工作 x 分 x 秒”。
 * 它不是消息，只由主时间线的折叠投影插入；Subrun 详情和消息投影都不产生它。
 */
export interface ConversationTurnWorkFoldVisualRow extends ConversationVisualRowBase {
  readonly kind: 'turn-work-fold';
  readonly fold: {
    /** 开启本轮的消息；折叠的展开状态按它记。 */
    readonly rootMessageId: string;
    readonly durationMs: number;
    readonly expanded: boolean;
    /** 这一轮帮忙的用户 Agent，已去重、按出现顺序，最多 3 个。 */
    readonly agents: readonly ConversationTurnWorkFoldAgent[];
    /** 去重后的总人数；超过 3 个时界面据此显示“等 N 个”。 */
    readonly agentCount: number;
  };
}

/** 决策卡行：排在提出（或转交）它的那次运行末尾，运行还在继续时也在。只由主时间线插入。 */
export interface ConversationDecisionCardsVisualRow extends ConversationVisualRowBase {
  readonly kind: 'decision-cards';
  readonly cards: readonly DecisionCard[];
}

/** 消息画布的唯一展示 item。 */
export type ConversationVisualRow =
  | ConversationMessageVisualRow
  | ConversationTurnWorkFoldVisualRow
  | ConversationDecisionCardsVisualRow;

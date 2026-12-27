import type { ComputedRef, InjectionKey } from 'vue';
import type { DecisionCard } from '@app/schemas/conversation-decisions';
import type { DecisionCardPort } from './decisionCardPort';

/** 说明正文里的图片和链接由通用渲染器创建，拿不到卡片的 props，经它取得卡片与动作。 */
export const DECISION_BODY_CONTEXT_KEY: InjectionKey<{
  readonly card: ComputedRef<DecisionCard>;
  readonly port: ComputedRef<DecisionCardPort>;
}> = Symbol('conversation:decision-body');

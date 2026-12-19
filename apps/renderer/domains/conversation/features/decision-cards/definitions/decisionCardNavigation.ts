/**
 * 请求在目标对话加载并拿到决策卡后，一次性定位到指定的决策卡。
 *
 * requestId 单调递增：即使同一段对话已打开且重复点击同一张卡的通知，也会触发新一轮定位。
 */
export interface DecisionCardJumpRequest {
  readonly requestId: number;
  readonly conversationId: string;
  readonly decisionCardId: string;
}

/** 虚拟列表定位结果：already-visible 表示原本就在可视区内，没有滚动。 */
export type DecisionCardScrollResult = 'scrolled' | 'already-visible' | 'not-found';

/** 完整定位流程结果。 */
export type DecisionCardLocateResult =
  | DecisionCardScrollResult
  | 'ineligible'
  | 'not-in-window'
  | 'aborted';

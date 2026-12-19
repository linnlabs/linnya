/**
 * 决策卡定位的轻量公开入口：供导航层与 ConversationHost 同步接入，
 * 不引入 DecisionCard Vue 组件树与样式，避免把卡片 UI 提前拉进首屏入口包。
 */
export type {
  DecisionCardJumpRequest,
  DecisionCardLocateResult,
  DecisionCardScrollResult,
} from './definitions/decisionCardNavigation';
export {
  DECISION_CARD_SCROLL_TOP_OFFSET_PX,
  findDecisionCardRowIndex,
  isDecisionCardVisibleInViewport,
  isJumpableDecisionCard,
  resolveDecisionCardTargetScrollOffset,
  shouldMoveFocusToDecisionCard,
  type DecisionCardFocusPolicyInput,
  type DecisionCardScrollOffsetInput,
  type DecisionCardViewportGeometry,
} from './functions/decisionCardJump';
export {
  findDecisionCardElement,
  findDecisionCardFocusTarget,
  isTextEntryElement,
  readDecisionCardViewportBounds,
} from './orchestration/decisionCardElement';
export {
  clearDecisionCardJump,
  consumeDecisionCardJump,
  requestDecisionCardJump,
} from './orchestration/requestDecisionCardJump';
export {
  useDecisionCardJump,
  type UseDecisionCardJumpParams,
} from './orchestration/useDecisionCardJump';

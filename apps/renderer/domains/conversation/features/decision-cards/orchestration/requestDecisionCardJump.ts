import type { DecisionCardJumpRequest } from '../definitions/decisionCardNavigation';
import { useDecisionCardStore } from '../store/decisionCardStore';
import { isTextEntryElement } from './decisionCardElement';

const MODIFIER_ONLY_KEYS = new Set([
  'Alt', 'AltGraph', 'CapsLock', 'Control', 'Fn', 'Meta', 'NumLock', 'ScrollLock', 'Shift',
]);

export interface DecisionCardJumpFocusSnapshot {
  readonly initialActiveElement: Element | null;
  readonly userTypedSinceRequest: boolean;
}

interface ActiveJumpFocusTracker {
  readonly requestId: number;
  readonly initialActiveElement: Element | null;
  userTypedSinceRequest: boolean;
  readonly dispose: () => void;
}

let activeTracker: ActiveJumpFocusTracker | null = null;

function disposeFocusTracker(): void {
  if (!activeTracker) return;
  activeTracker.dispose();
  activeTracker = null;
}

function startFocusTracker(requestId: number): void {
  disposeFocusTracker();
  if (typeof document === 'undefined') return;

  const initialActiveElement = document.activeElement;
  const tracker: ActiveJumpFocusTracker = {
    requestId,
    initialActiveElement,
    userTypedSinceRequest: false,
    dispose: () => {
      document.removeEventListener('keydown', handleKeyDown, true);
      document.removeEventListener('beforeinput', handleTextActivity, true);
      document.removeEventListener('input', handleTextActivity, true);
      document.removeEventListener('compositionstart', handleTextActivity, true);
      document.removeEventListener('focusin', handleFocusIn, true);
    },
  };

  function handleKeyDown(event: KeyboardEvent): void {
    if (MODIFIER_ONLY_KEYS.has(event.key)) return;
    if (isTextEntryElement(event.target instanceof Element ? event.target : document.activeElement)) {
      tracker.userTypedSinceRequest = true;
    }
  }

  function handleTextActivity(event: Event): void {
    if (isTextEntryElement(event.target instanceof Element ? event.target : document.activeElement)) {
      tracker.userTypedSinceRequest = true;
    }
  }

  function handleFocusIn(event: FocusEvent): void {
    const target = event.target instanceof Element ? event.target : document.activeElement;
    if (target && target !== initialActiveElement && isTextEntryElement(target)) {
      tracker.userTypedSinceRequest = true;
    }
  }

  // 捕获阶段监听，确保在卡片晚到或异步加载期间用户一旦进入输入框打字即可感知，不抢焦点。
  document.addEventListener('keydown', handleKeyDown, true);
  document.addEventListener('beforeinput', handleTextActivity, true);
  document.addEventListener('input', handleTextActivity, true);
  document.addEventListener('compositionstart', handleTextActivity, true);
  document.addEventListener('focusin', handleFocusIn, true);
  activeTracker = tracker;
}

/**
 * 发起一次定位到决策卡的请求；由导航层在打开对话提交后调用，由对话宿主在卡片就绪后一次性消费。
 */
export function requestDecisionCardJump(
  conversationId: string,
  decisionCardId: string,
): DecisionCardJumpRequest {
  const request = useDecisionCardStore().requestJump(conversationId, decisionCardId);
  startFocusTracker(request.requestId);
  return request;
}

export function readDecisionCardJumpFocusSnapshot(
  requestId: number,
): DecisionCardJumpFocusSnapshot | null {
  if (!activeTracker || activeTracker.requestId !== requestId) return null;
  return {
    initialActiveElement: activeTracker.initialActiveElement,
    userTypedSinceRequest: activeTracker.userTypedSinceRequest,
  };
}

export function consumeDecisionCardJump(requestId: number): void {
  useDecisionCardStore().consumeJump(requestId);
  if (activeTracker?.requestId === requestId) {
    disposeFocusTracker();
  }
}

export function clearDecisionCardJump(): void {
  useDecisionCardStore().clearJump();
  disposeFocusTracker();
}

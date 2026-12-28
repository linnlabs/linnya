import {
  isDecisionCardVisibleInViewport,
  resolveDecisionCardTargetScrollOffset,
} from '../functions/decisionCardJump';

const NON_TEXT_INPUT_TYPES = new Set([
  'button', 'checkbox', 'color', 'file', 'hidden', 'image', 'radio', 'range', 'reset', 'submit',
]);

export function isTextEntryElement(element: Element | null): boolean {
  if (!(element instanceof HTMLElement)) return false;
  const editable = element.getAttribute('contenteditable');
  if (element.isContentEditable || editable === '' || editable === 'true' || editable === 'plaintext-only') return true;
  if (element instanceof HTMLTextAreaElement) return !element.disabled && !element.readOnly;
  if (element instanceof HTMLInputElement) {
    return !element.disabled && !element.readOnly && !NON_TEXT_INPUT_TYPES.has(element.type.toLowerCase());
  }
  return false;
}

export function findDecisionCardElement(container: ParentNode, decisionCardId: string): HTMLElement | null {
  for (const el of container.querySelectorAll<HTMLElement>('[data-decision-id]')) {
    if (el.dataset.decisionId === decisionCardId) return el;
  }
  return null;
}

/**
 * 卡片已挂载时返回目标 scrollTop；若 skipIfVisible 且卡片完整落在可视区（扣除底部 sticky 输入区）内则返回 'visible'；未挂载返回 null。
 */
export function resolveMountedDecisionCardScroll(
  scrollElement: HTMLElement,
  decisionCardId: string,
  skipIfVisible: boolean,
): number | 'visible' | null {
  const scrollRect = scrollElement.getBoundingClientRect();
  const card = scrollRect.height > 0 ? findDecisionCardElement(scrollElement, decisionCardId) : null;
  if (!card) return null;
  const footer = scrollElement.querySelector('.panel-footer');
  const footerRect = footer instanceof HTMLElement ? footer.getBoundingClientRect() : null;
  const viewportTop = scrollRect.top + scrollElement.clientTop;
  const viewportBottom = footerRect && footerRect.height > 0
    ? Math.min(scrollRect.bottom, footerRect.top)
    : scrollRect.bottom;
  const rect = card.getBoundingClientRect();
  if (skipIfVisible && isDecisionCardVisibleInViewport({
    cardTop: rect.top,
    cardBottom: rect.bottom,
    viewportTop,
    viewportBottom,
  })) return 'visible';
  return resolveDecisionCardTargetScrollOffset({
    scrollTop: scrollElement.scrollTop,
    scrollHeight: scrollElement.scrollHeight,
    clientHeight: scrollElement.clientHeight,
    viewportTop,
    cardTop: rect.top,
  });
}

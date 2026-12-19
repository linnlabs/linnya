const NON_TEXT_INPUT_TYPES = new Set([
  'button', 'checkbox', 'color', 'file', 'hidden', 'image', 'radio', 'range', 'reset', 'submit',
]);

function isContentEditableElement(element: HTMLElement): boolean {
  if (element.isContentEditable) return true;
  const attr = element.getAttribute('contenteditable');
  return attr === '' || attr === 'true' || attr === 'plaintext-only';
}

export function isTextEntryElement(element: Element | null): boolean {
  if (!(element instanceof HTMLElement)) return false;
  if (isContentEditableElement(element)) return true;
  if (element instanceof HTMLTextAreaElement) {
    return !element.disabled && !element.readOnly;
  }
  if (element instanceof HTMLInputElement) {
    if (element.disabled || element.readOnly) return false;
    return !NON_TEXT_INPUT_TYPES.has(element.type.toLowerCase());
  }
  return false;
}

export function findDecisionCardElement(
  container: ParentNode,
  decisionCardId: string,
): HTMLElement | null {
  const candidates = container.querySelectorAll<HTMLElement>('[data-decision-id]');
  for (const candidate of candidates) {
    if (candidate.dataset.decisionId === decisionCardId) return candidate;
  }
  return null;
}

export function findDecisionCardFocusTarget(cardElement: HTMLElement): HTMLElement {
  return cardElement.querySelector<HTMLElement>('.decision-card__title[tabindex="-1"]') ?? cardElement;
}

/**
 * 读取对话滚动容器的真实可视垂直范围：扣除底部 sticky 输入区，
 * 避免卡片被输入框遮住时仍被误判为“已在可视区内”。
 */
export function readDecisionCardViewportBounds(
  scrollElement: HTMLElement,
): { readonly viewportTop: number; readonly viewportBottom: number } | null {
  const scrollRect = scrollElement.getBoundingClientRect();
  if (scrollRect.height <= 0) return null;
  const viewportTop = scrollRect.top + scrollElement.clientTop;
  const footer = scrollElement.querySelector('.panel-footer');
  const footerRect = footer instanceof HTMLElement ? footer.getBoundingClientRect() : null;
  const viewportBottom = footerRect && footerRect.height > 0
    ? Math.min(scrollRect.bottom, footerRect.top)
    : scrollRect.bottom;
  return { viewportTop, viewportBottom };
}

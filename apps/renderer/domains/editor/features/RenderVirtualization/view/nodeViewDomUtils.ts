export function setOptionalAttribute(
  el: HTMLElement,
  name: string,
  value: unknown
): void {
  if (
    value === null ||
    value === undefined ||
    value === false ||
    value === '' ||
    (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean')
  ) {
    el.removeAttribute(name)
    return
  }

  el.setAttribute(name, String(value))
}

/** 只有块自己的测高或规格高度需要行内样式。默认块继承窗口估高，避免逐个创建 CSSStyleDeclaration。 */
export function syncPlaceholderHeight(element: HTMLElement, height: number | undefined): boolean {
  if (height === undefined && !element.hasAttribute('style')) return false
  const next = height === undefined ? '' : `${Math.max(1, Math.round(height))}px`
  if (element.style.minHeight === next) return false
  element.style.minHeight = next
  return true
}

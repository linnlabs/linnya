/** 围栏里一个成对的标签；属性值在这里转义，`content` 由调用方决定要不要转义。 */
export function wrapTag(tagName: string, content: string, attrs: Record<string, unknown> = {}): string {
  const trimmedContent = content.trim();
  const attrText = formatAttributes(attrs);
  if (!trimmedContent) {
    return attrText ? `<${tagName} ${attrText} />` : `<${tagName} />`;
  }
  const openTag = attrText ? `<${tagName} ${attrText}>` : `<${tagName}>`;
  return `${openTag}\n${trimmedContent}\n</${tagName}>`;
}

function formatAttributes(attrs: Record<string, unknown>): string {
  return Object.entries(attrs)
    .filter(([, value]) => typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')
    .map(([key, value]) => `${key}="${escapeAttribute(String(value))}"`)
    .join(' ');
}

function escapeAttribute(value: string): string {
  return escapeMarkup(value).replace(/"/g, '&quot;');
}

/** 动态文字里的尖括号只当文字，不能提前结束围栏。 */
export function escapeMarkup(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

import { createIsolatedMarked } from '@linnya/markdown-document-core/marked';
import { normalizeDecisionHref, type DecisionMaterial } from '@app/schemas/conversation-decisions';

const markdown = createIsolatedMarked();

export interface DecisionReference {
  readonly kind: DecisionMaterial['kind'];
  readonly href: string;
  readonly title: string;
  /** file URL 交给文件合同校验，不能把解码后的空格、百分号当成原始 URL。 */
  readonly address: string;
}

/** 只遍历解析出的链接和图片。引用式链接已在分词时展开，代码里的示例不触发读取。 */
export function decisionReferences(body: string): DecisionReference[] {
  const references = new Map<string, DecisionReference>();
  markdown.walkTokens(markdown.lexer(body), token => {
    if (token.type !== 'image' && token.type !== 'link') return;
    // marked 的扩展 token 类型也能给出相同的 type，先收窄到实际链接字段。
    if (typeof token.href !== 'string' || typeof token.text !== 'string') return;
    const address = token.href;
    const href = normalizeDecisionHref(address);
    const lower = href.toLowerCase();
    if (lower.startsWith('https://') || lower.startsWith('http://')) return;
    if (token.type === 'link' && (lower.startsWith('mailto:') || href.startsWith('#'))) return;
    const kind = token.type === 'image' ? 'image' : href.startsWith('workspace:/') ? 'document' : 'file';
    // 图片也可能包在指向原图的链接里。只固定一份，仍要按图片格式核对。
    const previous = references.get(href);
    if (previous && (kind !== 'image' || previous.kind === 'image')) return;
    references.set(href, { kind, href, title: token.text.trim().slice(0, 200), address });
  });
  return [...references.values()];
}

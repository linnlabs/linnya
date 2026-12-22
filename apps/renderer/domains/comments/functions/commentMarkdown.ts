import { openExternalUrl } from '@/shared/utils/openExternalUrl';

export interface CommentMarkdownRuntime {
  readonly parseMarkdownDocument: typeof import('@linnya/markdown-document-core').parseMarkdownDocument;
  readonly createMarkdownDocumentFragment: typeof import('@linnya/markdown-document-core').createMarkdownDocumentFragment;
}

let cachedRuntime: CommentMarkdownRuntime | null = null;
let loadingPromise: Promise<CommentMarkdownRuntime> | null = null;

/** 读取已加载的 Markdown 只读运行时；尚未加载时返回 null。 */
export function getLoadedCommentMarkdownRuntime(): CommentMarkdownRuntime | null {
  return cachedRuntime;
}

/**
 * 按需加载 `@linnya/markdown-document-core` 与其样式，避免评论域被首屏壳层引用时提前打入编辑器解析器与 KaTeX。
 */
export async function loadCommentMarkdownRuntime(): Promise<CommentMarkdownRuntime> {
  if (cachedRuntime) return cachedRuntime;
  loadingPromise ??= Promise.all([
    import('@linnya/markdown-document-core'),
    import('@linnya/markdown-document-core/style.css'),
  ])
    .then(([markdownCore]) => {
      cachedRuntime = {
        parseMarkdownDocument: markdownCore.parseMarkdownDocument,
        createMarkdownDocumentFragment: markdownCore.createMarkdownDocumentFragment,
      };
      return cachedRuntime;
    })
    .catch((error: unknown) => {
      loadingPromise = null;
      throw error;
    });
  return loadingPromise;
}

const SAFE_EXTERNAL_URL_PATTERN = /^https?:\/\//i;
const MENTION_PATTERN = /(^|[\s(（[【,，。；;：:!?！？])(@[^\s,，。；;：:!?！？)）\]】]+)/g;

function isInsideMentionExcludedElement(node: Text): boolean {
  const parent = node.parentElement;
  if (!parent) return false;
  return parent.closest('a, code, pre, [data-type="inline-math"], [data-type="block-math"]') !== null;
}

function highlightMentionsInFragment(fragment: DocumentFragment, doc: Document): void {
  const textNodes: Text[] = [];
  const walker = doc.createTreeWalker(fragment, NodeFilter.SHOW_TEXT);
  let current = walker.nextNode();
  while (current !== null) {
    if (current.nodeType === Node.TEXT_NODE) {
      const textNode = current as Text;
      if (textNode.data.includes('@') && !isInsideMentionExcludedElement(textNode)) {
        textNodes.push(textNode);
      }
    }
    current = walker.nextNode();
  }

  for (const textNode of textNodes) {
    const source = textNode.data;
    MENTION_PATTERN.lastIndex = 0;
    let match = MENTION_PATTERN.exec(source);
    if (!match) continue;
    const replacement = doc.createDocumentFragment();
    let cursor = 0;
    while (match) {
      const prefix = match[1] ?? '';
      const mention = match[2] ?? '';
      const mentionStart = match.index + prefix.length;
      if (mentionStart > cursor) {
        replacement.append(doc.createTextNode(source.slice(cursor, mentionStart)));
      }
      const span = doc.createElement('span');
      span.className = 'comment-markdown__mention';
      span.textContent = mention;
      replacement.append(span);
      cursor = mentionStart + mention.length;
      match = MENTION_PATTERN.exec(source);
    }
    if (cursor < source.length) {
      replacement.append(doc.createTextNode(source.slice(cursor)));
    }
    textNode.replaceWith(replacement);
  }
}

/**
 * 将评论的 Markdown 文本投影为只读 DOM 片段：
 * - 复用 `@linnya/markdown-document-core` 的唯一只读 schema；
 * - 评论合同不放图片，将任何 `<img>` 降级为替代文字以避免意外资源请求；
 * - 仅保留 `http(s)` 链接，其余协议去掉 `href`；
 * - 为正文中的 `@提及` 添加语义高亮类。
 */
export function renderCommentMarkdownFragment(
  markdown: string,
  doc: Document,
  runtime: CommentMarkdownRuntime,
): DocumentFragment {
  const parsed = runtime.parseMarkdownDocument(markdown);
  const fragment = runtime.createMarkdownDocumentFragment(parsed, doc);

  for (const image of fragment.querySelectorAll('img')) {
    const alt = image.getAttribute('alt') ?? '';
    image.replaceWith(doc.createTextNode(alt));
  }

  for (const anchor of fragment.querySelectorAll('a')) {
    const href = anchor.getAttribute('href')?.trim() ?? '';
    if (!SAFE_EXTERNAL_URL_PATTERN.test(href)) {
      anchor.removeAttribute('href');
      anchor.removeAttribute('target');
      anchor.removeAttribute('rel');
    } else {
      anchor.setAttribute('rel', 'noopener noreferrer nofollow');
      anchor.setAttribute('title', href);
    }
  }

  highlightMentionsInFragment(fragment, doc);
  return fragment;
}

/** 拦截只读评论正文中的链接点击，统一经宿主安全外部打开通道打开。 */
export function handleCommentMarkdownLinkClick(event: MouseEvent): void {
  const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
  if (!(link instanceof HTMLAnchorElement)) return;
  event.preventDefault();
  event.stopPropagation();
  const href = link.getAttribute('href')?.trim() ?? '';
  if (!SAFE_EXTERNAL_URL_PATTERN.test(href)) return;
  if (event.button === 0 || event.button === 1) {
    void openExternalUrl(href);
  }
}

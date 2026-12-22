import type {
  DocumentCommentAuthor,
  DocumentCommentFailureCode,
  DocumentCommentLabel,
  DocumentCommentReply,
  DocumentCommentTarget,
  DocumentCommentThread,
} from '@app/schemas';
import type {
  CommentAuthorNameResolver,
  CommentThreadGroupView,
  PartitionedCommentThreads,
} from '../definitions/commentUi';
import type { CommentMessageKey } from '../locales/commentMessages';

/** 同一处多条评论默认最多显示四行，超出部分收起为“还有 N 条”。 */
export const COMMENT_GROUP_FOLD_LIMIT = 4;

const ASCII_ALNUM = /[0-9a-zA-Z]/;
const UNDERLINE_FORBIDDEN_PREV = /[A-Za-z0-9_+]/;

export function isAgentCommentAuthor(author: DocumentCommentAuthor): boolean {
  return author.kind === 'agent';
}

export function getCommentConversationId(author: DocumentCommentAuthor): string | null {
  return author.kind === 'user' ? null : author.conversationId;
}

/**
 * 解析评论作者显示名：
 * - 用户固定显示为 “我”；
 * - Agent 优先经宿主注册表取当前名称，已退役或未提供解析器时退回评论内保存的名字；
 * - 外部调用方显示自报名字，未报时显示 “Linnya CLI”。
 */
export function formatCommentAuthorName(
  author: DocumentCommentAuthor,
  options: {
    readonly nameAuthor?: CommentAuthorNameResolver;
    readonly message: (key: CommentMessageKey) => string;
  },
): string {
  if (author.kind === 'user') return options.message('comments.author.me');
  const resolved = options.nameAuthor?.(author)?.trim();
  if (resolved) return resolved;
  if (author.kind === 'agent') return author.name;
  return author.name ?? options.message('comments.author.externalFallback');
}

/** 取讨论的最后一条回复；没有回复时返回 null。 */
export function getLastCommentReply(
  thread: Pick<DocumentCommentThread, 'replies'>,
): DocumentCommentReply | null {
  if (thread.replies.length === 0) return null;
  return thread.replies[thread.replies.length - 1] ?? null;
}

/**
 * 判断一条未解决讨论是否属于“Agent 已回复”：
 * - 必须仍未解决；
 * - 至少有一条回复，且最后一条回复来自 Agent。
 * Agent 主动发起但无人回复的审阅评论不算“已回复”；用户跟进回复后说明讨论继续推进，也不再计入批量解决。
 */
export function isAgentRepliedThread(
  thread: Pick<DocumentCommentThread, 'resolvedAt' | 'replies'>,
): boolean {
  if (thread.resolvedAt !== null) return false;
  const lastReply = getLastCommentReply(thread);
  return lastReply !== null && lastReply.author.kind === 'agent';
}

export function listAgentRepliedThreadIds(
  threads: readonly Pick<DocumentCommentThread, 'id' | 'resolvedAt' | 'replies'>[],
): readonly string[] {
  return threads.filter(isAgentRepliedThread).map(thread => thread.id);
}

/** 保持原有内容顺序，同时稳定把“内容已删除”的讨论排到最后。 */
export function orderCommentThreadsForList(
  threads: readonly DocumentCommentThread[],
): readonly DocumentCommentThread[] {
  const active: DocumentCommentThread[] = [];
  const deleted: DocumentCommentThread[] = [];
  for (const thread of threads) {
    if (thread.anchor === 'deleted') deleted.push(thread);
    else active.push(thread);
  }
  return [...active, ...deleted];
}

/** 按未解决 / 已解决拆分成两页，每页内均保持内容顺序且内容已删除的排在最后。 */
export function partitionCommentThreads(
  threads: readonly DocumentCommentThread[],
): PartitionedCommentThreads {
  const ordered = orderCommentThreadsForList(threads);
  const unresolved: DocumentCommentThread[] = [];
  const resolved: DocumentCommentThread[] = [];
  for (const thread of ordered) {
    if (thread.resolvedAt === null) unresolved.push(thread);
    else resolved.push(thread);
  }
  return { unresolved, resolved };
}

/**
 * 同一处多条评论的收起规则：
 * - 不超过 4 条或用户已点开全部时全部显示；
 * - 要打开的那一条落在收起部分里时自动全部展开，避免选中项不可见。
 */
export function resolveVisibleGroupThreads(
  threads: readonly DocumentCommentThread[],
  activeThreadId: string | null,
  expandedAll: boolean,
): CommentThreadGroupView {
  if (expandedAll || threads.length <= COMMENT_GROUP_FOLD_LIMIT) {
    return { visible: threads, hiddenCount: 0, isExpanded: true };
  }
  const activeIndex = activeThreadId === null
    ? -1
    : threads.findIndex(thread => thread.id === activeThreadId);
  if (activeIndex >= COMMENT_GROUP_FOLD_LIMIT) {
    return { visible: threads, hiddenCount: 0, isExpanded: true };
  }
  return {
    visible: threads.slice(0, COMMENT_GROUP_FOLD_LIMIT),
    hiddenCount: threads.length - COMMENT_GROUP_FOLD_LIMIT,
    isExpanded: false,
  };
}

/** 解析评论指向位置的单行展示文字：有选中原文取原文，其次取摘录，最后取位置名称。 */
export function resolveCommentTargetText(
  target: DocumentCommentTarget,
  resolveLabel: (label: DocumentCommentLabel) => string,
): string {
  const quoteText = target.quote?.text.trim();
  if (quoteText) return quoteText;
  const excerpt = target.excerpt?.trim();
  if (excerpt) return excerpt;
  return resolveLabel(target.label);
}

function hasUnescapedDelimiterOrTrailingBackslash(body: string, delimiter: string): boolean {
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    if (ch === '\\') {
      if (i + 1 >= body.length) return true;
      i += 1;
      continue;
    }
    if (ch === delimiter) return true;
  }
  return false;
}

/** 与 `@linnya/markdown-document-core` 的 `canUseInlineMathShorthand` 保持同一边界判定。 */
function isValidInlineMathShorthand(body: string, prevChar: string, nextChar: string): boolean {
  if (body.length === 0 || body.includes('\n')) return false;
  if (prevChar === '$' || nextChar === '$') return false;
  if (ASCII_ALNUM.test(nextChar)) return false;
  if (/^\s/.test(body) || /\s$/.test(body)) return false;
  if (hasUnescapedDelimiterOrTrailingBackslash(body, '$')) return false;
  let backticks = 0;
  for (let i = 0; i < body.length; i += 1) {
    if (body[i] === '`') backticks += 1;
  }
  return backticks % 2 === 0;
}

/** 将行内代码（任意反引号长度，按 CommonMark 规范去单层首尾空格）提入占位符，防止内部符号被当作格式去掉。 */
function protectInlineCodeSpans(
  source: string,
  stash: (verbatim: string) => string,
): string {
  let out = '';
  let i = 0;
  while (i < source.length) {
    if (source[i] === '\\' && i + 1 < source.length) {
      out += source.slice(i, i + 2);
      i += 2;
      continue;
    }
    if (source[i] !== '`') {
      out += source[i];
      i += 1;
      continue;
    }
    let tickCount = 0;
    while (i + tickCount < source.length && source[i + tickCount] === '`') tickCount += 1;
    const fence = '`'.repeat(tickCount);
    let search = i + tickCount;
    let found = -1;
    while (search < source.length) {
      const idx = source.indexOf(fence, search);
      if (idx < 0) break;
      const beforeOk = idx === i + tickCount || source[idx - 1] !== '`';
      const afterOk = idx + tickCount >= source.length || source[idx + tickCount] !== '`';
      if (beforeOk && afterOk) {
        found = idx;
        break;
      }
      search = idx + 1;
    }
    if (found < 0) {
      out += fence;
      i += tickCount;
      continue;
    }
    let inner = source.slice(i + tickCount, found);
    if (inner.length >= 2 && inner.startsWith(' ') && inner.endsWith(' ') && inner.trim().length > 0) {
      inner = inner.slice(1, -1);
    }
    out += stash(inner);
    i = found + tickCount;
  }
  return out;
}

/** 按与 `portableMathematics` 一致的边界提取行内公式与显式 `[inlineMath latex="…"]` 到占位符，避免误伤 `$5 和 $10`。 */
function protectInlineMath(
  source: string,
  stash: (verbatim: string) => string,
): string {
  const withExplicit = source.replace(/\[inlineMath latex="([^"\n]*)"\]/g, (_m, encoded: string) => {
    try {
      return stash(decodeURIComponent(encoded));
    } catch {
      return stash(encoded);
    }
  });

  let out = '';
  let i = 0;
  while (i < withExplicit.length) {
    if (withExplicit[i] === '\\' && i + 1 < withExplicit.length) {
      out += withExplicit.slice(i, i + 2);
      i += 2;
      continue;
    }
    if (withExplicit[i] !== '$') {
      out += withExplicit[i];
      i += 1;
      continue;
    }
    const prevChar = i > 0 ? withExplicit[i - 1]! : '';
    const match = /^\$((?:\\[^\n]|[^$\\\n])+?)\$/.exec(withExplicit.slice(i));
    if (match) {
      const body = match[1]!;
      const nextChar = withExplicit[i + match[0].length] ?? '';
      if (isValidInlineMathShorthand(body, prevChar, nextChar)) {
        out += stash(body);
        i += match[0].length;
        continue;
      }
    }
    out += '$';
    i += 1;
  }
  return out;
}

/** 仅按与 `portableInlineSyntax` 相同的边界去掉自定义短写法（`++` / `==`），避免破坏 `C++` 或 `===`。 */
function stripGuardedCustomMarks(source: string): string {
  let text = source.replace(/\+\+([^+\n]+?)\+\+/g, (match, body: string, offset: number, full: string) => {
    const prevChar = offset > 0 ? full[offset - 1]! : '';
    const nextChar = full[offset + match.length] ?? '';
    if (UNDERLINE_FORBIDDEN_PREV.test(prevChar) || nextChar === '+') return match;
    if (/^[+\s]/.test(body) || /[+\s]$/.test(body)) return match;
    return body;
  });
  text = text.replace(/==([^=\n]+?)==/g, (match, body: string, offset: number, full: string) => {
    const prevChar = offset > 0 ? full[offset - 1]! : '';
    const nextChar = full[offset + match.length] ?? '';
    if (prevChar === '=' || nextChar === '=') return match;
    if (/^\s/.test(body) || /\s$/.test(body)) return match;
    return body;
  });
  return text;
}

/**
 * 将评论的 Markdown 正文去掉格式标记，用于收起态两行摘要和单行列表。
 * 保持同步、零重依赖，避免收起态触发 Markdown 渲染运行时加载；
 * 代码块、行内代码与公式内容先受保护再剥离外层标记，不破坏 `__init__`、`a*b*c` 与 `$5 和 $10`。
 */
export function stripMarkdownToPlainText(markdown: string): string {
  const placeholders: string[] = [];
  const stash = (verbatim: string): string => {
    const index = placeholders.length;
    placeholders.push(verbatim);
    return `\uE030${index}\uE031`;
  };

  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const nonCodeBlocks: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;
    // 1. 围栏代码块（0–3 空格缩进的 ``` 或 ~~~）：正文原样保护，不剥离内部符号。
    const fenceMatch = /^[ ]{0,3}(`{3,}|~{3,})/.exec(line);
    if (fenceMatch) {
      const fenceChar = fenceMatch[1]![0]!;
      const fenceLen = fenceMatch[1]!.length;
      const closePattern = new RegExp(`^[ ]{0,3}${fenceChar}{${fenceLen},}[ \\t]*$`);
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !closePattern.test(lines[i]!)) {
        codeLines.push(lines[i]!);
        i += 1;
      }
      if (i < lines.length) i += 1;
      nonCodeBlocks.push(stash(codeLines.join('\n')));
      continue;
    }

    // 2. 块级公式（行首 $$）：同样原样保护公式内容。
    if (/^[ ]{0,3}\$\$/.test(line)) {
      const singleLine = /^[ ]{0,3}\$\$((?:\\[\s\S]|(?!\$\$)[^\\])*)\$\$[ \t]*$/.exec(line);
      if (singleLine) {
        nonCodeBlocks.push(stash(singleLine[1]!.trim()));
        i += 1;
        continue;
      }
      const mathLines: string[] = [line.replace(/^[ ]{0,3}\$\$/, '')];
      let j = i + 1;
      let closed = false;
      while (j < lines.length) {
        const endMatch = /^(.*)\$\$[ \t]*$/.exec(lines[j]!);
        if (endMatch) {
          mathLines.push(endMatch[1]!);
          closed = true;
          j += 1;
          break;
        }
        mathLines.push(lines[j]!);
        j += 1;
      }
      if (closed) {
        nonCodeBlocks.push(stash(mathLines.join('\n').trim()));
        i = j;
        continue;
      }
    }

    // 3. 普通块级行：去掉分隔线、引用、标题与列表前缀。
    if (/^[ ]{0,3}(?:[-*_][ \t]*){3,}$/.test(line)) {
      nonCodeBlocks.push(' ');
      i += 1;
      continue;
    }
    let stripped = line;
    stripped = stripped.replace(/^[ \t]*(?:>[ \t]?)+/, '');
    stripped = stripped.replace(/^[ \t]*#{1,6}[ \t]+/, '');
    stripped = stripped.replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/, '');
    nonCodeBlocks.push(stripped);
    i += 1;
  }

  let text = nonCodeBlocks.join('\n');

  // 4. 先保护行内代码，再按解析器同款边界保护行内公式。
  text = protectInlineCodeSpans(text, stash);
  text = protectInlineMath(text, stash);

  // 5. 图片保留替代文字，链接保留可见文字（标签内若含强调，由后续步骤继续剥离）。
  text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1');
  text = text.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
  text = text.replace(/\[([^\]]+)\]\[[^\]]*\]/g, '$1');

  // 6. 去掉显式行内短码与 HTML 包装标签。
  text = text.replace(/\[(?:highlight|textStyle)(?:\s+[^\]]*)?\]([\s\S]*?)\[\/(?:highlight|textStyle)\]/g, '$1');
  text = text.replace(/<\/?(?:u|sub|sup|mark|strong|em|del|s|br)\b[^>]*>/gi, '');

  // 7. 迭代剥离嵌套强调与自定义标记直至稳定；下划线仅在非词内位置剥离，保留 foo_bar_baz。
  let previous = '';
  let guard = 0;
  while (text !== previous && guard < 6) {
    previous = text;
    guard += 1;
    text = stripGuardedCustomMarks(text);
    text = text.replace(/~~(?=\S)(.+?)(?<=\S)~~/g, '$1');
    text = text.replace(/\*\*\*(?=\S)(.+?)(?<=\S)\*\*\*/g, '$1');
    text = text.replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, '$1');
    text = text.replace(/(^|[^0-9A-Za-z_])__(?=\S)(.+?)(?<=\S)__(?=$|[^0-9A-Za-z_])/g, '$1$2');
    text = text.replace(/\*(?=\S)([^*\n]+?)(?<=\S)\*/g, '$1');
    text = text.replace(/(^|[^0-9A-Za-z_])_(?=\S)([^_\n]+?)(?<=\S)_(?=$|[^0-9A-Za-z_])/g, '$1$2');
  }

  // 8. 还原 Markdown 反斜杠转义字符（如 \*、\$）。
  text = text.replace(/\\([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~])/g, '$1');

  // 9. 还原被保护的代码与公式片段。
  text = text.replace(/\uE030(\d+)\uE031/g, (_match, rawIndex: string) => {
    return placeholders[Number(rawIndex)] ?? '';
  });

  return text.replace(/\s+/g, ' ').trim();
}

const FAILURE_CODE_TO_KEY: Readonly<Record<DocumentCommentFailureCode, CommentMessageKey>> = {
  document_not_found: 'comments.error.document_not_found',
  comments_unavailable: 'comments.error.comments_unavailable',
  comment_not_found: 'comments.error.comment_not_found',
  comment_exists: 'comments.error.comment_exists',
  part_not_found: 'comments.error.part_not_found',
  quote_not_found: 'comments.error.quote_not_found',
  not_allowed: 'comments.error.not_allowed',
  comment_failed: 'comments.error.comment_failed',
};

export function commentFailureMessageKey(code: DocumentCommentFailureCode): CommentMessageKey {
  return FAILURE_CODE_TO_KEY[code];
}

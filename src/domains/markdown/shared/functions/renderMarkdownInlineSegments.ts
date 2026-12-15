import { isRecord, wrapMarkdownEmphasis } from '@linnya/foundation';
import { compareMarkdownInlineMarkPriority } from './markdownMarkPriority';

type InlineWrapper =
  | { readonly type: 'link'; readonly target: string }
  | { readonly type: 'bold' | 'italic' | 'strike' | 'code' };

export interface MarkdownInlineSegment {
  readonly text: string;
  readonly wrappers: readonly InlineWrapper[];
}

interface InlineSpan {
  readonly wrapper: InlineWrapper;
  readonly start: number;
  end: number;
}

export function escapeLinkHref(href: string): string {
  return href.replace(/([()])/g, '\\$1');
}

/** 文字已由调用方完成转义或原子节点投影。只保留会实际写出语法的 mark。 */
export function markdownInlineWrappers(
  marks: readonly { readonly type?: unknown; readonly attrs?: unknown }[],
): readonly InlineWrapper[] {
  const wrappers: InlineWrapper[] = [];
  for (const { type, attrs } of marks) {
    // 空目标也是合法 Markdown 链接。过滤空串会让 [string]() 再读时变成普通文字。
    if (type === 'link' && isRecord(attrs) && typeof attrs.href === 'string') {
      const href = escapeLinkHref(attrs.href);
      const title = typeof attrs.title === 'string' && attrs.title ? ` "${attrs.title.replace(/"/g, '\\"')}"` : '';
      wrappers.push({ type, target: `${href}${title}` });
    } else if (type === 'bold' || type === 'italic' || type === 'strike' || type === 'code') {
      wrappers.push({ type });
    }
  }
  return wrappers;
}

function sameWrapper(current: InlineWrapper, next: InlineWrapper | undefined): boolean {
  if (current.type === 'link') return next?.type === 'link' && current.target === next.target;
  return current.type === next?.type;
}

function codespan(content: string): string {
  // 反斜杠在行内代码中没有转义语义，围栏必须长于正文里的最长反引号串。
  const longest = (content.match(/`+/g) ?? []).reduce((length, run) => Math.max(length, run.length), 0);
  const fence = '`'.repeat(longest + 1);
  const padding = /^`|`$/.test(content) || (/^ .* $/.test(content) && /[^ ]/.test(content)) ? ' ' : '';
  return `${fence}${padding}${content}${padding}${fence}`;
}

/**
 * 链接和强调等长时链接在外。若强调完整包住链接，则必须让更长的强调在外，
 * 否则链接两旁原本在强调内的空格会被当成范围边缘移出，甚至使分隔符失配。
 * 代码始终在最内层，不能把其他样式写进代码围栏。
 */
export function renderMarkdownInlineSegments(segments: readonly MarkdownInlineSegment[]): string {
  const active = new Map<InlineWrapper['type'], InlineSpan>();
  const spans = segments.map(({ wrappers }, index) => wrappers.map(wrapper => {
    const previous = active.get(wrapper.type);
    if (previous && previous.end === index && sameWrapper(wrapper, previous.wrapper)) {
      previous.end++;
      return previous;
    }
    const span = { wrapper, start: index, end: index + 1 };
    active.set(wrapper.type, span);
    return span;
  }));
  const ordered = segments.map(({ text }, index) => {
    // 交叉选区要有确定的全序。仅在两两包含时比较跨度会形成循环，导致同一选区随 mark 输入顺序拆开。
    const link = spans[index].find(span => span.wrapper.type === 'link');
    const layer = (span: InlineSpan) => {
      if (span.wrapper.type === 'code') return 3;
      if (span === link) return 1;
      if (!link || (span.start <= link.start && span.end >= link.end && (span.start < link.start || span.end > link.end))) return 0;
      // 与链接只部分交叠的强调在链接内重新打开，不拆成两个同址链接。
      return 2;
    };
    const wrappers = spans[index].sort((left, right) =>
      layer(left) - layer(right) || left.start - right.start || right.end - left.end
      || compareMarkdownInlineMarkPriority(left.wrapper.type, right.wrapper.type),
    ).map(span => span.wrapper);
    return { text, wrappers };
  });
  return renderRange(ordered, 0);
}

/** 按连续范围从内向外写出。引用、公式和代码会切开文本节点，不能逐节点关闭再打开强调。 */
function renderRange(segments: readonly MarkdownInlineSegment[], depth: number): string {
  let result = '';
  for (let index = 0; index < segments.length;) {
    const current = segments[index];
    const wrapper = current.wrappers[depth];
    if (!wrapper) {
      result += current.text;
      index += 1;
      continue;
    }
    let end = index + 1;
    while (end < segments.length && sameWrapper(wrapper, segments[end].wrappers[depth])) end += 1;
    const content = renderRange(segments.slice(index, end), depth + 1);
    if (wrapper.type === 'code') {
      result += codespan(content);
    } else if (wrapper.type === 'link') {
      // 紧贴链接的字面感叹号不能变成图片起点。
      result = result.replace(/(?<!\\)!$/, '\\!');
      result += `[${content}](${wrapper.target})`;
    } else {
      // 只把范围两端的空白移到外侧，保留连续范围内部的空白。
      const leading = content.match(/^\s*/)?.[0] ?? '';
      const trailing = content.slice(leading.length).match(/\s*$/)?.[0] ?? '';
      const body = content.slice(leading.length, content.length - trailing.length);
      // 下一段另开标记时，实际邻居一定是标点（分隔符、左尖括号或反引号）。
      const next = segments[end];
      const after = trailing || (next?.wrappers[depth] ? '' : next?.text ?? '');
      result += leading;
      if (body) result += wrapMarkdownEmphasis(wrapper.type, body, result, after);
      result += trailing;
    }
    index = end;
  }
  return result;
}

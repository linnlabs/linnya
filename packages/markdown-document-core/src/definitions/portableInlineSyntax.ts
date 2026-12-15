import { wrapMarkdownEmphasis } from '@linnya/foundation';
import type { JSONContent, MarkdownToken } from '@tiptap/core';

export type GuardedInlineMarkKind = 'bold' | 'italic' | 'strike' | 'underline' | 'highlight' | 'superscript' | 'subscript';

type GuardedMarkCode = 'S' | 'I' | 'D' | 'U' | 'H' | 'P' | 'B';

const MARK_TO_CODE: Readonly<Record<GuardedInlineMarkKind, GuardedMarkCode>> = {
  bold: 'S',
  italic: 'I',
  strike: 'D',
  underline: 'U',
  highlight: 'H',
  superscript: 'P',
  subscript: 'B',
};

const CODE_TO_MARK: Readonly<Record<GuardedMarkCode, GuardedInlineMarkKind>> = {
  S: 'bold',
  I: 'italic',
  D: 'strike',
  U: 'underline',
  H: 'highlight',
  P: 'superscript',
  B: 'subscript',
};

const SENTINEL_START = '\uE020LNY';
const SENTINEL_END = '\uE021';
const UNDERLINE_FORBIDDEN_PREV = /[A-Za-z0-9_+]/;
const ASCII_ALNUM = /[0-9a-zA-Z]/;

const activeSentinelPrefixStack: string[] = [];

/**
 * 判断片段内反引号数量是否为偶数；供行内公式与自定义行内标记的解析与写出共用，
 * 避免从代码片段外匹配到代码片段内的符号（如 `C++ … `Desktop development with C++``）而撕裂行内代码。
 */
export function hasBalancedBackticks(text: string): boolean {
  let count = 0;
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === '`') count += 1;
  }
  return count % 2 === 0;
}

function readLastChar(text: string): string {
  return text.length > 0 ? text[text.length - 1] : '';
}

/** 读取已产出前序 inline token 末尾字符，供行内分词边界检查复用。 */
export function readPreviousTokenLastChar(tokens: readonly MarkdownToken[]): string {
  const last = tokens[tokens.length - 1];
  return last && typeof last.raw === 'string' ? readLastChar(last.raw) : '';
}

function hasUnescapedDelimiterOrTrailingBackslash(body: string, delimiter: string): boolean {
  for (let index = 0; index < body.length; index += 1) {
    const ch = body[index];
    if (ch === '\\') {
      if (index + 1 >= body.length) return true;
      index += 1;
      continue;
    }
    if (ch === delimiter) return true;
  }
  return false;
}

/**
 * `++…++` 下划线短写法的唯一边界判断，供解析分词与序列化写出共用：
 * 要求起止 `++` 不紧邻标识符/空白/第三个 `+`，正文不含换行、内部 `++` 或未闭合反引号。
 */
export function canUseUnderlineShorthand(
  body: string,
  prevChar: string,
  nextChar: string,
): boolean {
  if (body.length === 0 || body.includes('\n')) return false;
  if (UNDERLINE_FORBIDDEN_PREV.test(prevChar) || nextChar === '+') return false;
  if (/^[+\s]/.test(body) || /[+\s]$/.test(body)) return false;
  if (body.includes('++')) return false;
  return hasBalancedBackticks(body);
}

/**
 * `==…==` 无色高亮短写法的唯一边界判断，供解析分词与序列化写出共用：
 * 拒绝紧邻 `=`（如 `===`/`!==`）、首尾空白、内部 `=`、换行与未闭合反引号。
 */
export function canUseHighlightShorthand(
  body: string,
  prevChar: string,
  nextChar: string,
): boolean {
  if (body.length === 0 || body.includes('\n')) return false;
  if (prevChar === '=' || nextChar === '=') return false;
  if (/^\s/.test(body) || /\s$/.test(body)) return false;
  if (body.includes('=')) return false;
  return hasBalancedBackticks(body);
}

/**
 * `~…~` 下标与 `^…^` 上标短写法的唯一边界判断，供解析分词与序列化写出共用：
 * 拒绝紧邻同名分隔符、首尾空白、未转义分隔符或尾部悬空反斜杠、未闭合反引号，
 * 以及含空白且紧接 ASCII 字母/数字的片段（如 `^12.0.0 || ^14.0.0`、`2^n/2 ... 2^n`）。
 */
export function canUseScriptShorthand(
  delimiter: '~' | '^',
  body: string,
  prevChar: string,
  nextChar: string,
): boolean {
  if (body.length === 0 || body.includes('\n')) return false;
  if (prevChar === delimiter || nextChar === delimiter) return false;
  if (/^\s/.test(body) || /\s$/.test(body)) return false;
  if (hasUnescapedDelimiterOrTrailingBackslash(body, delimiter)) return false;
  if (!hasBalancedBackticks(body)) return false;
  if (/\s/.test(body) && ASCII_ALNUM.test(nextChar)) return false;
  return true;
}

/**
 * `$…$` 行内公式短写法的唯一边界判断，供解析分词与序列化写出共用：
 * 沿用 Pandoc/GFM 边界，拒绝紧邻 `$`、结尾紧接 ASCII 字母/数字、首尾空白、换行、
 * 未转义 `$` / 悬空反斜杠及未闭合反引号。
 */
export function canUseInlineMathShorthand(
  latex: string,
  prevChar: string,
  nextChar: string,
): boolean {
  if (latex.length === 0 || latex.includes('\n')) return false;
  if (prevChar === '$' || nextChar === '$') return false;
  if (ASCII_ALNUM.test(nextChar)) return false;
  if (/^\s/.test(latex) || /\s$/.test(latex)) return false;
  if (hasUnescapedDelimiterOrTrailingBackslash(latex, '$')) return false;
  return hasBalancedBackticks(latex);
}

export function formatExplicitInlineMath(latex: string): string {
  return `[inlineMath latex="${encodeURIComponent(latex)}"]`;
}

export function wrapGuardedMark(
  kind: GuardedInlineMarkKind,
  body: string,
  before: string,
  after: string,
): string {
  const prevChar = readLastChar(before);
  const nextChar = after[0] ?? '';
  switch (kind) {
    case 'bold':
    case 'italic':
    case 'strike':
      return wrapMarkdownEmphasis(kind, body, before, after);
    case 'underline':
      return canUseUnderlineShorthand(body, prevChar, nextChar)
        ? `++${body}++`
        : `<u>${body}</u>`;
    case 'highlight':
      return canUseHighlightShorthand(body, prevChar, nextChar)
        ? `==${body}==`
        : `[highlight]${body}[/highlight]`;
    case 'superscript':
      return canUseScriptShorthand('^', body, prevChar, nextChar)
        ? `^${body}^`
        : `<sup>${body}</sup>`;
    case 'subscript':
      return canUseScriptShorthand('~', body, prevChar, nextChar)
        ? `~${body}~`
        : `<sub>${body}</sub>`;
  }
}

function wrapExplicitGuardedMark(kind: GuardedInlineMarkKind, body: string): string {
  switch (kind) {
    case 'bold':
      return `<strong>${body}</strong>`;
    case 'italic':
      return `<em>${body}</em>`;
    case 'strike':
      return `<del>${body}</del>`;
    case 'underline':
      return `<u>${body}</u>`;
    case 'highlight':
      return `[highlight]${body}[/highlight]`;
    case 'superscript':
      return `<sup>${body}</sup>`;
    case 'subscript':
      return `<sub>${body}</sub>`;
  }
}

export function withInlineMarkSentinels<T>(prefix: string, render: () => T): T {
  activeSentinelPrefixStack.push(prefix);
  try {
    return render();
  } finally {
    activeSentinelPrefixStack.pop();
  }
}

/**
 * 由强调、下划线、无色高亮、上下标的 `renderMarkdown` 调用：
 * 在 `renderPortableInlineChildren` 作用域内输出成对哨兵，延后到邻居与代码围栏就位后再按共用边界函数决定短写法或显式写法；
 * 脱离上下文单独调用时直接按无邻居边界判断，避免漏掉内容自身非法（如 `a=b`、`a++b`）的情况。
 */
export function formatGuardedMarkOutput(kind: GuardedInlineMarkKind, content: string): string {
  const prefix = activeSentinelPrefixStack[activeSentinelPrefixStack.length - 1];
  if (prefix !== undefined) {
    const code = MARK_TO_CODE[kind];
    return `${prefix}${code}+${SENTINEL_END}${content}${prefix}${code}-${SENTINEL_END}`;
  }
  return wrapGuardedMark(kind, content, '', '');
}

export function isGuardedInlineMark(mark: NonNullable<JSONContent['marks']>[number]): boolean {
  if (mark.type === 'bold' || mark.type === 'italic' || mark.type === 'strike') return true;
  if (mark.type === 'underline' || mark.type === 'superscript' || mark.type === 'subscript') {
    return true;
  }
  if (mark.type === 'highlight') {
    const color = mark.attrs?.color;
    return color === undefined || color === null;
  }
  return false;
}

export function createInlineSentinelPrefix(content: readonly JSONContent[]): string {
  const fingerprint = JSON.stringify(content);
  let prefix = SENTINEL_START;
  while (fingerprint.includes(prefix)) {
    prefix += 'X';
  }
  return prefix;
}

export function createInlineSentinel(prefix: string, payload: string): string {
  return `${prefix}${payload}${SENTINEL_END}`;
}

function isGuardedMarkCode(value: string): value is GuardedMarkCode {
  return Object.prototype.hasOwnProperty.call(CODE_TO_MARK, value);
}

function readSentinelPayloadAt(
  source: string,
  position: number,
  prefix: string,
): { readonly payload: string; readonly endIndex: number } | null {
  if (!source.startsWith(prefix, position)) return null;
  const endPos = source.indexOf(SENTINEL_END, position + prefix.length);
  if (endPos < 0) return null;
  return {
    payload: source.slice(position + prefix.length, endPos),
    endIndex: endPos + SENTINEL_END.length,
  };
}

function endsWithMarkSentinel(output: string, prefix: string): boolean {
  if (!output.endsWith(SENTINEL_END)) return false;
  const start = output.lastIndexOf(prefix);
  if (start < 0) return false;
  const payload = output.slice(start + prefix.length, output.length - SENTINEL_END.length);
  return payload.length === 2 && isGuardedMarkCode(payload[0]) && (payload[1] === '+' || payload[1] === '-');
}

function peekNextEffectiveCharForMath(source: string, position: number, prefix: string): string {
  if (position >= source.length) return '';
  const sentinel = readSentinelPayloadAt(source, position, prefix);
  if (!sentinel) return source[position];
  // 若紧邻另一个待展开的行内公式，当前公式用 `$…$` 后下一个公式会因前邻 `$` 改用 `[inlineMath …]`，
  // 其首字符必为 `[`；若紧邻自定义标记哨兵，标记起止符均不会触发 `$` 或字母数字冲突。
  if (sentinel.payload.startsWith('M')) return '[';
  return '';
}

/**
 * 先按左到右展开全部行内公式哨兵，再按最内层优先展开自定义标记哨兵：
 * - 前置已还原代码围栏，保证外层标记能看见代码正文里的反引号、`++`、`=`、`~`、`^`；
 * - 行内公式在标记之前展开，保证外层高亮能看见回退后的 `[inlineMath latex="…"]` 中的 `=`；
 * - 标记按栈由内向外收口，确保每个短写法与显式写法选择都基于最终的左右字符与完整正文。
 */
export function resolveInlineSentinels(
  rendered: string,
  prefix: string,
  codeReplacements: ReadonlyMap<string, string>,
  mathLatexById: ReadonlyMap<string, string>,
): string {
  let withCodes = rendered;
  for (const [placeholder, codespan] of codeReplacements) {
    withCodes = withCodes.replace(placeholder, () => codespan);
  }

  let withMath = withCodes;
  if (mathLatexById.size > 0) {
    let output = '';
    let cursor = 0;
    while (cursor < withCodes.length) {
      const nextSentinelPos = withCodes.indexOf(prefix, cursor);
      if (nextSentinelPos < 0) {
        output += withCodes.slice(cursor);
        break;
      }
      if (nextSentinelPos > cursor) {
        output += withCodes.slice(cursor, nextSentinelPos);
      }
      const parsed = readSentinelPayloadAt(withCodes, nextSentinelPos, prefix);
      if (!parsed) {
        output += withCodes.slice(nextSentinelPos);
        break;
      }
      if (parsed.payload.startsWith('M')) {
        const latex = mathLatexById.get(parsed.payload.slice(1));
        if (latex !== undefined) {
          const prevChar = endsWithMarkSentinel(output, prefix) ? '' : readLastChar(output);
          const nextChar = peekNextEffectiveCharForMath(withCodes, parsed.endIndex, prefix);
          output += canUseInlineMathShorthand(latex, prevChar, nextChar)
            ? `$${latex}$`
            : formatExplicitInlineMath(latex);
          cursor = parsed.endIndex;
          continue;
        }
      }
      output += withCodes.slice(nextSentinelPos, parsed.endIndex);
      cursor = parsed.endIndex;
    }
    withMath = output;
  }

  type MarkItem =
    | { readonly kind: 'text'; readonly value: string }
    | { readonly kind: 'open'; readonly mark: GuardedInlineMarkKind }
    | { readonly kind: 'close'; readonly mark: GuardedInlineMarkKind };

  const items: MarkItem[] = [];
  let cursor = 0;
  let hasMarkSentinel = false;
  while (cursor < withMath.length) {
    const nextPos = withMath.indexOf(prefix, cursor);
    if (nextPos < 0) {
      items.push({ kind: 'text', value: withMath.slice(cursor) });
      break;
    }
    if (nextPos > cursor) {
      items.push({ kind: 'text', value: withMath.slice(cursor, nextPos) });
    }
    const parsed = readSentinelPayloadAt(withMath, nextPos, prefix);
    if (!parsed) {
      items.push({ kind: 'text', value: withMath.slice(nextPos) });
      break;
    }
    if (
      parsed.payload.length === 2 &&
      isGuardedMarkCode(parsed.payload[0]) &&
      (parsed.payload[1] === '+' || parsed.payload[1] === '-')
    ) {
      hasMarkSentinel = true;
      items.push({
        kind: parsed.payload[1] === '+' ? 'open' : 'close',
        mark: CODE_TO_MARK[parsed.payload[0]],
      });
    } else {
      items.push({ kind: 'text', value: withMath.slice(nextPos, parsed.endIndex) });
    }
    cursor = parsed.endIndex;
  }

  if (!hasMarkSentinel) return withMath;

  const stack: Array<{ readonly mark: GuardedInlineMarkKind | null; readonly chunks: string[] }> = [
    { mark: null, chunks: [] },
  ];

  const readPreviousChunk = (chunks: readonly string[]): string => {
    for (let index = chunks.length - 1; index >= 0; index -= 1) {
      if (chunks[index].length > 0) return chunks[index];
    }
    return '';
  };

  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    if (item.kind === 'text') {
      stack[stack.length - 1].chunks.push(item.value);
      continue;
    }
    if (item.kind === 'open') {
      stack.push({ mark: item.mark, chunks: [] });
      continue;
    }
    const top = stack[stack.length - 1];
    if (top.mark === item.mark && stack.length > 1) {
      stack.pop();
      const parent = stack[stack.length - 1];
      const body = top.chunks.join('');
      const before = readPreviousChunk(parent.chunks);
      const nextItem = items[index + 1];
      const after = nextItem?.kind === 'text' ? nextItem.value : '';
      parent.chunks.push(wrapGuardedMark(item.mark, body, before, after));
    } else {
      // 理论上 @tiptap/markdown 始终按 LIFO 闭合；极端异常交叉时回退为显式闭合，不泄露哨兵。
      let matchIndex = -1;
      for (let stackIndex = stack.length - 1; stackIndex > 0; stackIndex -= 1) {
        if (stack[stackIndex].mark === item.mark) {
          matchIndex = stackIndex;
          break;
        }
      }
      if (matchIndex > 0) {
        const innerTail = stack.splice(matchIndex);
        const target = innerTail[0];
        const body = innerTail.map(frame => frame.chunks.join('')).join('');
        stack[stack.length - 1].chunks.push(wrapExplicitGuardedMark(target.mark ?? item.mark, body));
      }
    }
  }

  while (stack.length > 1) {
    const unclosed = stack.pop();
    if (!unclosed || unclosed.mark === null) break;
    stack[stack.length - 1].chunks.push(wrapExplicitGuardedMark(unclosed.mark, unclosed.chunks.join('')));
  }

  return stack[0].chunks.join('');
}

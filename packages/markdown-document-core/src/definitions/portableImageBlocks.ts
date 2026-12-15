import type {
  AnyExtension,
  JSONContent,
  MarkdownParseHelpers,
  MarkdownRendererHelpers,
  MarkdownToken,
  RenderContext,
} from '@tiptap/core';
import { isRecord } from '@linnya/foundation';

const EMPTY_PARAGRAPH_MARKDOWN = '&nbsp;';
const NBSP_CHAR = '\u00A0';
const INLINE_IMG_HTML = /^<img\b([^>]*?)\/?>$/i;
const INLINE_ANCHOR_OPEN_HTML = /^<a\b([^>]*)>$/i;
const INLINE_ANCHOR_CLOSE_HTML = /^<\/a\s*>$/i;
const HTML_ATTR_PATTERN =
  /([a-zA-Z_:][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

/** 超出 Unicode 范围的数字实体按原文保留；直接转换会抛 RangeError，让整篇文档打不开。 */
function decodeNumericEntity(code: number, source: string): string {
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : source;
}

function decodeBasicHtmlEntities(value: string): string {
  return value.replace(
    /&(amp|quot|lt|gt|apos|#39|#(\d+)|#x([0-9a-fA-F]+));/gi,
    (match, name: string, dec?: string, hex?: string) => {
      const lower = name.toLowerCase();
      if (lower === 'amp') return '&';
      if (lower === 'quot') return '"';
      if (lower === 'lt') return '<';
      if (lower === 'gt') return '>';
      if (lower === 'apos' || lower === '#39') return "'";
      if (dec) return decodeNumericEntity(Number.parseInt(dec, 10), match);
      if (hex) return decodeNumericEntity(Number.parseInt(hex, 16), match);
      return match;
    },
  );
}

function parseHtmlTagAttributes(rawAttributes: string): Map<string, string> {
  const attrs = new Map<string, string>();
  HTML_ATTR_PATTERN.lastIndex = 0;
  let match = HTML_ATTR_PATTERN.exec(rawAttributes);
  while (match !== null) {
    const key = match[1].toLowerCase();
    const rawValue = match[2] ?? match[3] ?? match[4] ?? '';
    attrs.set(key, decodeBasicHtmlEntities(rawValue));
    match = HTML_ATTR_PATTERN.exec(rawAttributes);
  }
  return attrs;
}

function readInlineHtmlRaw(token: MarkdownToken): string | null {
  if (token.type !== 'html' || token.block === true) return null;
  const raw =
    typeof token.raw === 'string'
      ? token.raw
      : typeof token.text === 'string'
        ? token.text
        : '';
  return raw.trim();
}

function parseInlineImageHtmlToken(token: MarkdownToken): MarkdownToken | null {
  const raw = readInlineHtmlRaw(token);
  if (!raw) return null;
  const match = INLINE_IMG_HTML.exec(raw);
  if (!match) return null;
  const attrs = parseHtmlTagAttributes(match[1]);
  const src = attrs.get('src')?.trim() ?? '';
  if (!src) return null;
  const alt = attrs.get('alt') ?? '';
  const title = attrs.has('title') ? (attrs.get('title') ?? null) : null;
  return {
    type: 'image',
    raw: typeof token.raw === 'string' ? token.raw : raw,
    href: src,
    text: alt,
    title,
  };
}

function parseInlineAnchorOpen(token: MarkdownToken): { href: string; title: string | null } | null {
  const raw = readInlineHtmlRaw(token);
  if (!raw) return null;
  const match = INLINE_ANCHOR_OPEN_HTML.exec(raw);
  if (!match) return null;
  const attrs = parseHtmlTagAttributes(match[1]);
  const href = attrs.get('href')?.trim() ?? '';
  if (!href) return null;
  const title = attrs.has('title') ? (attrs.get('title') ?? null) : null;
  return { href, title };
}

function isInlineAnchorClose(token: MarkdownToken): boolean {
  const raw = readInlineHtmlRaw(token);
  return raw !== null && INLINE_ANCHOR_CLOSE_HTML.test(raw);
}

function containsImageToken(tokens: readonly MarkdownToken[]): boolean {
  return tokens.some(
    token =>
      token.type === 'image' ||
      (Array.isArray(token.tokens) && containsImageToken(token.tokens)),
  );
}

/**
 * 在纯 token 层把行内 HTML `<img>` 与 `<a href="…"><img …></a>` 转为标准 `image` / `link` token。
 * 原因：`@tiptap/markdown` 在浏览器有 DOMParser 时会经 `toInlineContent` 静默丢弃块级 `image`，
 * 而在 Node 侧又会把它落成纯文本再转义成 `&lt;img&gt;`；提前在词法层统一处理可让两端结果一致且不丢图。
 */
export function preprocessInlineImageHtmlTokens(
  tokens: readonly MarkdownToken[],
): MarkdownToken[] {
  const result: MarkdownToken[] = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    const anchor = parseInlineAnchorOpen(token);
    if (anchor) {
      let closeIndex = -1;
      for (let cursor = index + 1; cursor < tokens.length; cursor += 1) {
        if (parseInlineAnchorOpen(tokens[cursor])) break;
        if (isInlineAnchorClose(tokens[cursor])) {
          closeIndex = cursor;
          break;
        }
      }
      if (closeIndex !== -1) {
        const inner = preprocessInlineImageHtmlTokens(tokens.slice(index + 1, closeIndex));
        if (containsImageToken(inner)) {
          const raw = tokens
            .slice(index, closeIndex + 1)
            .map(item => (typeof item.raw === 'string' ? item.raw : ''))
            .join('');
          result.push({
            type: 'link',
            raw,
            href: anchor.href,
            title: anchor.title,
            tokens: inner,
          });
          index = closeIndex;
          continue;
        }
      }
    }

    const imgToken = parseInlineImageHtmlToken(token);
    if (imgToken) {
      result.push(imgToken);
      continue;
    }

    if (Array.isArray(token.tokens)) {
      const processedChildren = preprocessInlineImageHtmlTokens(token.tokens);
      result.push({ ...token, tokens: processedChildren });
      continue;
    }

    result.push(token);
  }
  return result;
}

function isCodeMarkedText(node: JSONContent): boolean {
  return (
    node.type === 'text' &&
    Array.isArray(node.marks) &&
    node.marks.some(mark => mark.type === 'code')
  );
}

function trimEdgeWhitespace(nodes: readonly JSONContent[], edge: 'start' | 'end'): JSONContent[] {
  const result = [...nodes];
  while (result.length > 0) {
    const index = edge === 'start' ? 0 : result.length - 1;
    const node = result[index];
    // 紧贴块级图片边界的硬换行已由独立块边界表达；若留在段落边缘，序列化后会在段尾多出空行并破坏二次往返。
    if (node.type === 'hardBreak') {
      result.splice(index, 1);
      continue;
    }
    if (node.type !== 'text' || typeof node.text !== 'string' || isCodeMarkedText(node)) {
      break;
    }
    const trimmed =
      edge === 'start'
        ? node.text.replace(/^[ \t\r\n]+/, '')
        : node.text.replace(/[ \t\r\n]+$/, '');
    if (trimmed.length === 0) {
      result.splice(index, 1);
      continue;
    }
    if (trimmed !== node.text) {
      result[index] = { ...node, text: trimmed };
    }
    break;
  }
  return result;
}

function cleanImageNode(node: JSONContent): JSONContent {
  // `@tiptap/markdown` 给外层强调/链接套 mark 时会给非文本节点补 `content: undefined`；这里还原为干净图片节点。
  return { type: 'image', ...(node.attrs ? { attrs: node.attrs } : {}) };
}

function hasImageNode(nodes: readonly JSONContent[]): boolean {
  return nodes.some(
    node => node.type === 'image' || (Array.isArray(node.content) && hasImageNode(node.content)),
  );
}

function applyLinkToMixedInlineNodes(
  nodes: readonly JSONContent[],
  href: string | null,
  title: string | null,
): JSONContent[] {
  return nodes.map(node => {
    if (node.type === 'image') {
      const existingAttrs = isRecord(node.attrs) ? node.attrs : {};
      // 保留已设的内层链接；无内层链接时把当前链接的 href 与 title 记录在图片属性上。
      if (typeof existingAttrs.linkHref === 'string' && existingAttrs.linkHref.length > 0) {
        return cleanImageNode(node);
      }
      return {
        type: 'image',
        attrs: {
          ...existingAttrs,
          ...(href ? { linkHref: href } : {}),
          ...(href && title ? { linkTitle: title } : {}),
        },
      };
    }
    if (node.type === 'text') {
      const existingMarks = Array.isArray(node.marks) ? node.marks : [];
      if (existingMarks.some(mark => mark.type === 'link')) return node;
      return {
        ...node,
        marks: [...existingMarks, { type: 'link', attrs: { href, title } }],
      };
    }
    if (Array.isArray(node.content)) {
      return { ...node, content: applyLinkToMixedInlineNodes(node.content, href, title) };
    }
    return node;
  });
}

/**
 * 把一组行内 token 转为合法的块级节点列表，是段落、标题、列表项、任务项与表格单元格共用的唯一拆块规则。
 * 原因：本包 `image` 是块级节点，不能作为 `paragraph` / `heading` 的子节点；统一按图片边界切分可保证
 * 文字保留原容器语义、图片与链接不丢失，且 Node 与浏览器两端往返一致。
 */
export function splitInlineTokensIntoBlocks(
  tokens: readonly MarkdownToken[],
  helpers: MarkdownParseHelpers,
  wrapInline: (content: JSONContent[]) => JSONContent,
): JSONContent[] {
  const processed = preprocessInlineImageHtmlTokens(tokens);
  const inlineNodes = processed.length > 0 ? helpers.parseInline(processed) : [];
  if (!inlineNodes.some(node => node.type === 'image')) {
    return [wrapInline([...inlineNodes])];
  }

  const blocks: JSONContent[] = [];
  let pendingInline: JSONContent[] = [];
  let afterImage = false;
  const flushInline = (beforeImage: boolean) => {
    let content = pendingInline;
    if (afterImage) content = trimEdgeWhitespace(content, 'start');
    if (beforeImage) content = trimEdgeWhitespace(content, 'end');
    pendingInline = [];
    if (content.length > 0) {
      blocks.push(wrapInline(content));
    }
  };

  for (const node of inlineNodes) {
    if (node.type === 'image') {
      flushInline(true);
      blocks.push(cleanImageNode(node));
      afterImage = true;
    } else {
      pendingInline.push(node);
    }
  }
  flushInline(false);
  return blocks.length > 0 ? blocks : [wrapInline([])];
}

function isEmptyParagraph(node: JSONContent | undefined): boolean {
  return node?.type === 'paragraph' && (!Array.isArray(node.content) || node.content.length === 0);
}

/**
 * 列表项与任务项的 schema 均要求 `paragraph block*`；当首块是图片、标题或引用等非段落节点时
 * 补一个前置空段，避免 `Node.check()` 抛错，并在写出时还原到列表标记行。
 */
function normalizeListItemBlocks(blocks: readonly JSONContent[]): JSONContent[] {
  if (blocks.length === 0) return [{ type: 'paragraph', content: [] }];
  if (blocks[0].type === 'paragraph') return [...blocks];
  return [{ type: 'paragraph', content: [] }, ...blocks];
}

function isSameLineOrderedListToken(token: MarkdownToken): boolean {
  const nested = Array.isArray(token.tokens) ? token.tokens[0] : undefined;
  return Boolean(
    typeof token.text === 'string' &&
      token.text.length > 0 &&
      Array.isArray(token.tokens) &&
      token.tokens.length === 1 &&
      nested?.type === 'list' &&
      Boolean(nested.ordered) &&
      nested.raw === token.text,
  );
}

function parsePortableListItem(
  token: MarkdownToken,
  helpers: MarkdownParseHelpers,
): JSONContent | JSONContent[] {
  if (token.type !== 'list_item') return [];
  const wrapParagraph = (content: JSONContent[]) => helpers.createNode('paragraph', undefined, content);
  const parseBlockChildren = helpers.parseBlockChildren ?? helpers.parseChildren;

  if (isSameLineOrderedListToken(token)) {
    const text = typeof token.text === 'string' ? token.text : '';
    const inlineTokens = helpers.tokenizeInline
      ? helpers.tokenizeInline(text)
      : [{ type: 'text', raw: text, text }];
    const content = normalizeListItemBlocks(
      splitInlineTokensIntoBlocks(inlineTokens, helpers, wrapParagraph),
    );
    return { type: 'listItem', content };
  }

  const rawTokens = Array.isArray(token.tokens) ? token.tokens : [];
  const blocks: JSONContent[] = [];
  let pendingBlockTokens: MarkdownToken[] = [];
  const flushBlockTokens = () => {
    if (pendingBlockTokens.length === 0) return;
    blocks.push(...parseBlockChildren(pendingBlockTokens));
    pendingBlockTokens = [];
  };

  for (const child of rawTokens) {
    if (child.type === 'text') {
      flushBlockTokens();
      if (Array.isArray(child.tokens) && child.tokens.length > 0) {
        blocks.push(...splitInlineTokensIntoBlocks(child.tokens, helpers, wrapParagraph));
      } else if (typeof child.text === 'string' && child.text.length > 0) {
        blocks.push(wrapParagraph([{ type: 'text', text: child.text }]));
      }
    } else {
      pendingBlockTokens.push(child);
    }
  }
  flushBlockTokens();

  return { type: 'listItem', content: normalizeListItemBlocks(blocks) };
}

function parsePortableTaskItem(token: MarkdownToken, helpers: MarkdownParseHelpers): JSONContent {
  const wrapParagraph = (content: JSONContent[]) => helpers.createNode('paragraph', {}, content);
  const blocks: JSONContent[] = [];
  if (Array.isArray(token.tokens) && token.tokens.length > 0) {
    blocks.push(...splitInlineTokensIntoBlocks(token.tokens, helpers, wrapParagraph));
  } else if (typeof token.text === 'string' && token.text.length > 0) {
    blocks.push(wrapParagraph([{ type: 'text', text: token.text }]));
  }
  const nestedTokens: unknown = token.nestedTokens;
  if (Array.isArray(nestedTokens) && nestedTokens.length > 0) {
    const validNested = nestedTokens.filter((item): item is MarkdownToken => isRecord(item));
    if (validNested.length > 0) {
      blocks.push(...helpers.parseChildren(validNested));
    }
  }
  return helpers.createNode(
    'taskItem',
    { checked: Boolean(token.checked) },
    normalizeListItemBlocks(blocks),
  );
}

type MarkdownRenderFn = (
  node: JSONContent,
  helpers: MarkdownRendererHelpers,
  ctx: RenderContext,
) => string;

/**
 * 列表项/任务项以“前置空段 + 非段落首块”开头时，把该首块直接放到标记同一行（如 `- ![图](…)`、
 * `1. ![图](…)`、`- [x] ![图](…)`），避免写出 `- \n  ![图](…)` 导致 marked 无法将其认作列表项。
 */
function renderPortableListItem(
  node: JSONContent,
  helpers: MarkdownRendererHelpers,
  ctx: RenderContext,
  baseRender: MarkdownRenderFn,
): string {
  const content = Array.isArray(node.content) ? node.content : [];
  if (content.length < 2 || !isEmptyParagraph(content[0]) || isEmptyParagraph(content[1])) {
    return baseRender(node, helpers, ctx);
  }

  const firstRendered = helpers.renderChildren([content[1]]);
  if (!firstRendered.includes('\n')) {
    return baseRender({ ...node, content: content.slice(1) }, helpers, ctx);
  }

  // 多行首块（如列表项内直接放引用块或代码块）保留第 1 行在标记行，后续行按列表标记宽度缩进。
  const markerPrefix = baseRender(
    { ...node, content: [{ type: 'paragraph', content: [] }] },
    helpers,
    ctx,
  );
  const configuredIndent = helpers.indent('');
  const continuationIndent =
    ctx.parentType === 'orderedList' && markerPrefix.length > configuredIndent.length
      ? ' '.repeat(markerPrefix.length)
      : configuredIndent;
  const lines = firstRendered.split('\n');
  let output = `${markerPrefix}${lines[0]}`;
  for (let index = 1; index < lines.length; index += 1) {
    output += `\n${continuationIndent}${lines[index]}`;
  }
  for (let index = 2; index < content.length; index += 1) {
    const child = content[index];
    const childRendered = helpers.renderChild
      ? helpers.renderChild(child, index)
      : helpers.renderChildren([child]);
    const indentedChild = childRendered
      .split('\n')
      .map(line => `${continuationIndent}${line}`)
      .join('\n');
    output += child.type === 'paragraph' ? `\n\n${indentedChild}` : `\n${indentedChild}`;
  }
  return output;
}

function parsePortableParagraph(
  token: MarkdownToken,
  helpers: MarkdownParseHelpers,
): JSONContent | JSONContent[] {
  const tokens = Array.isArray(token.tokens) ? token.tokens : [];
  if (
    tokens.length === 1 &&
    tokens[0].type === 'text' &&
    (tokens[0].raw === EMPTY_PARAGRAPH_MARKDOWN ||
      tokens[0].text === EMPTY_PARAGRAPH_MARKDOWN ||
      tokens[0].raw === NBSP_CHAR ||
      tokens[0].text === NBSP_CHAR)
  ) {
    const parsed = helpers.parseInline(tokens);
    if (
      parsed.length === 1 &&
      parsed[0].type === 'text' &&
      (parsed[0].text === EMPTY_PARAGRAPH_MARKDOWN || parsed[0].text === NBSP_CHAR)
    ) {
      return helpers.createNode('paragraph', undefined, []);
    }
  }
  return splitInlineTokensIntoBlocks(tokens, helpers, content =>
    helpers.createNode('paragraph', undefined, content),
  );
}

function parsePortableHeading(
  token: MarkdownToken,
  helpers: MarkdownParseHelpers,
): JSONContent | JSONContent[] {
  const level = typeof token.depth === 'number' && token.depth >= 1 ? token.depth : 1;
  const tokens = Array.isArray(token.tokens) ? token.tokens : [];
  return splitInlineTokensIntoBlocks(tokens, helpers, content =>
    helpers.createNode('heading', { level }, content),
  );
}

function parsePortableLink(
  token: MarkdownToken,
  helpers: MarkdownParseHelpers,
): ReturnType<MarkdownParseHelpers['applyMark']> | JSONContent[] {
  const href = typeof token.href === 'string' ? token.href : null;
  const title = typeof token.title === 'string' && token.title.length > 0 ? token.title : null;
  const rawTokens = Array.isArray(token.tokens) ? token.tokens : [];
  const parsed = helpers.parseInline(preprocessInlineImageHtmlTokens(rawTokens));
  if (!hasImageNode(parsed)) {
    return helpers.applyMark('link', parsed, { href, title });
  }
  return applyLinkToMixedInlineNodes(parsed, href, title);
}

/**
 * 为含行内内容的块级扩展和链接标记统一接入按图片拆块与链接图片保留规则。
 * 递归进入组合扩展（如 StarterKit），无需另写重复定义。
 */
export function configurePortableImageBlocks(extension: AnyExtension): AnyExtension {
  if (extension.type === 'mark' && extension.name === 'link') {
    return extension.configure().extend({
      parseMarkdown(token: MarkdownToken, helpers: MarkdownParseHelpers) {
        return parsePortableLink(token, helpers);
      },
    });
  }
  if (extension.type === 'node' && extension.name === 'paragraph') {
    return extension.configure().extend({
      parseMarkdown(token: MarkdownToken, helpers: MarkdownParseHelpers) {
        return parsePortableParagraph(token, helpers);
      },
    });
  }
  if (extension.type === 'node' && extension.name === 'heading') {
    return extension.configure().extend({
      parseMarkdown(token: MarkdownToken, helpers: MarkdownParseHelpers) {
        return parsePortableHeading(token, helpers);
      },
    });
  }
  if (extension.type === 'node' && extension.name === 'orderedList') {
    return extension.configure().extend({
      parseMarkdown(token: MarkdownToken, helpers: MarkdownParseHelpers) {
        if (token.type !== 'list' || !token.ordered) return [];
        const items = Array.isArray(token.items) ? token.items : [];
        // 上游 OrderedList.parseMarkdown 绕开了 ListItem.parseMarkdown，导致有序列表内图片不走统一拆块规则。
        const content = helpers.parseChildren(items);
        const attrs: Record<string, unknown> = {};
        if (typeof token.start === 'number' && token.start !== 1) attrs.start = token.start;
        if (typeof token.typeMarker === 'string' && token.typeMarker.length > 0) {
          attrs.type = token.typeMarker;
        }
        return Object.keys(attrs).length > 0
          ? { type: 'orderedList', attrs, content }
          : { type: 'orderedList', content };
      },
    });
  }
  if (extension.type === 'node' && extension.name === 'listItem') {
    const baseRender = extension.config.renderMarkdown as MarkdownRenderFn | undefined;
    return extension.configure().extend({
      parseMarkdown(token: MarkdownToken, helpers: MarkdownParseHelpers) {
        return parsePortableListItem(token, helpers);
      },
      ...(baseRender
        ? {
            renderMarkdown(
              node: JSONContent,
              helpers: MarkdownRendererHelpers,
              ctx: RenderContext,
            ) {
              return renderPortableListItem(node, helpers, ctx, baseRender);
            },
          }
        : {}),
    });
  }
  if (extension.type === 'node' && extension.name === 'taskItem') {
    const baseRender = extension.config.renderMarkdown as MarkdownRenderFn | undefined;
    return extension.configure().extend({
      parseMarkdown(token: MarkdownToken, helpers: MarkdownParseHelpers) {
        return parsePortableTaskItem(token, helpers);
      },
      ...(baseRender
        ? {
            renderMarkdown(
              node: JSONContent,
              helpers: MarkdownRendererHelpers,
              ctx: RenderContext,
            ) {
              return renderPortableListItem(node, helpers, ctx, baseRender);
            },
          }
        : {}),
    });
  }
  if (extension.type === 'extension' && typeof extension.config.addExtensions === 'function') {
    return extension.configure().extend({
      addExtensions() {
        const children = this.parent?.() ?? [];
        return children.map(child => configurePortableImageBlocks(child));
      },
    });
  }
  return extension;
}

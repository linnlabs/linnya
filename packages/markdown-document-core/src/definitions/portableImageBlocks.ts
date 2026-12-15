import type {
  AnyExtension,
  JSONContent,
  MarkdownParseHelpers,
  MarkdownRendererHelpers,
  MarkdownToken,
  RenderContext,
} from '@tiptap/core';
import { isRecord } from '@linnya/foundation';
import { renderPortableInlineChildren } from './portableCode';

const EMPTY_PARAGRAPH_MARKDOWN = '&nbsp;';
const NBSP_CHAR = '\u00A0';
// 连字符也是标签名的一部分，正则的单词边界会把 <img-card> 等自定义标签误当成图片或样式。
const INLINE_IMG_HTML = /^<img(?=\s|\/?>)([^>]*?)\/?>$/i;
const INLINE_ANCHOR_OPEN_HTML = /^<a(?=\s|>)([^>]*)>$/i;
const INLINE_ANCHOR_CLOSE_HTML = /^<\/a\s*>$/i;
const INLINE_PAIRED_TAG_OPEN_HTML = /^<(b|strong|i|em|u|s|del|sup|sub|picture)(?=\s|>)[^>]*>$/i;
const INLINE_PAIRED_TAG_CLOSE_HTML = /^<\/(b|strong|i|em|u|s|del|sup|sub|picture)\s*>$/i;
const INLINE_MARK_TOKEN_BY_TAG: Readonly<Record<string, string>> = {
  b: 'strong',
  strong: 'strong',
  i: 'em',
  em: 'em',
  u: 'underline',
  s: 'del',
  del: 'del',
  sup: 'superscript',
  sub: 'subscript',
};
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

function readInlinePairedTagOpen(token: MarkdownToken): string | null {
  const raw = readInlineHtmlRaw(token);
  if (!raw) return null;
  const match = INLINE_PAIRED_TAG_OPEN_HTML.exec(raw);
  return match ? match[1].toLowerCase() : null;
}

function readInlinePairedTagClose(token: MarkdownToken): string | null {
  const raw = readInlineHtmlRaw(token);
  if (!raw) return null;
  const match = INLINE_PAIRED_TAG_CLOSE_HTML.exec(raw);
  return match ? match[1].toLowerCase() : null;
}

function extractImageTokens(tokens: readonly MarkdownToken[]): MarkdownToken[] {
  const images: MarkdownToken[] = [];
  for (const token of tokens) {
    if (token.type === 'image') images.push(token);
    else if (Array.isArray(token.tokens)) images.push(...extractImageTokens(token.tokens));
  }
  return images;
}

/**
 * 在纯 token 层把行内 HTML `<img>`、`<a href="…">…</a>` 及便携 schema 已支持的常见行内成对标签
 *（`<b>`/`<strong>`、`<i>`/`<em>`、`<u>`、`<s>`/`<del>`、`<sup>`/`<sub>` 与含图的 `<picture>`）
 * 转为标准 token。
 * 原因：`@tiptap/markdown` 在浏览器有 DOMParser 时会丢弃块级 `image`（如 `<picture><img></picture>`），
 * 在 Node 无 DOMParser 时会把这些行内标签拼成转义纯文本，既破坏两端一致，又会让内嵌 URL 在二次解析时被 GFM autolink 改写。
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
        if (inner.length > 0) {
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

    const pairedTag = readInlinePairedTagOpen(token);
    if (pairedTag) {
      let closeIndex = -1;
      let depth = 1;
      for (let cursor = index + 1; cursor < tokens.length; cursor += 1) {
        if (readInlinePairedTagOpen(tokens[cursor]) === pairedTag) {
          depth += 1;
        } else if (readInlinePairedTagClose(tokens[cursor]) === pairedTag) {
          depth -= 1;
          if (depth === 0) {
            closeIndex = cursor;
            break;
          }
        }
      }
      if (closeIndex !== -1) {
        const inner = preprocessInlineImageHtmlTokens(tokens.slice(index + 1, closeIndex));
        if (pairedTag === 'picture') {
          const images = extractImageTokens(inner);
          if (images.length > 0) {
            result.push(...images);
            index = closeIndex;
            continue;
          }
        } else {
          const markTokenType = INLINE_MARK_TOKEN_BY_TAG[pairedTag];
          if (markTokenType && inner.length > 0) {
            const raw = tokens
              .slice(index, closeIndex + 1)
              .map(item => (typeof item.raw === 'string' ? item.raw : ''))
              .join('');
            result.push({
              type: markTokenType,
              raw,
              tokens: inner,
            });
            index = closeIndex;
            continue;
          }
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

function normalizeHeadingInlineBreaks(content: readonly JSONContent[]): JSONContent[] {
  // Setext 多行标题可带软换行 `\n`，而 ATX 标题（`## …`）只能占单行；
  // 将标题内非代码的软换行收成空格，避免写出成 `## 第一行\n第二行` 后二次读回把第二行拆成普通段落。
  return content.map(node => {
    if (node.type === 'text' && typeof node.text === 'string' && !isCodeMarkedText(node) && node.text.includes('\n')) {
      return { ...node, text: node.text.replace(/\s*\n\s*/g, ' ') };
    }
    return node;
  });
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
    helpers.createNode('heading', { level }, normalizeHeadingInlineBreaks(content)),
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

type MarkdownRenderFn = (
  node: JSONContent,
  helpers: MarkdownRendererHelpers,
  ctx: RenderContext,
) => string;

/**
 * 为段落、标题和链接标记统一接入按图片拆块、链接图片保留与安全行内代码写出规则。
 * 列表的解析与写出由 `portableLists.ts` 独立负责，避免两类职责混在同一文件里膨胀。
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
    const baseRender = extension.config.renderMarkdown as MarkdownRenderFn | undefined;
    return extension.configure().extend({
      parseMarkdown(token: MarkdownToken, helpers: MarkdownParseHelpers) {
        return parsePortableParagraph(token, helpers);
      },
      renderMarkdown(node: JSONContent, helpers: MarkdownRendererHelpers, ctx: RenderContext) {
        const content = Array.isArray(node.content) ? node.content : [];
        if (content.length === 0) {
          return baseRender ? baseRender(node, helpers, ctx) : '';
        }
        return renderPortableInlineChildren(content, helpers);
      },
    });
  }
  if (extension.type === 'node' && extension.name === 'heading') {
    return extension.configure().extend({
      parseMarkdown(token: MarkdownToken, helpers: MarkdownParseHelpers) {
        return parsePortableHeading(token, helpers);
      },
      renderMarkdown(node: JSONContent, helpers: MarkdownRendererHelpers) {
        const rawLevel = node.attrs?.level;
        const level = typeof rawLevel === 'number' && rawLevel >= 1 ? rawLevel : 1;
        const content = Array.isArray(node.content) ? node.content : [];
        if (content.length === 0) return '';
        const rendered = renderPortableInlineChildren(content, helpers).replace(/\s*\n\s*/g, ' ');
        return `${'#'.repeat(level)} ${rendered}`;
      },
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

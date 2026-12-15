import type { AnyExtension, Attributes, JSONContent, MarkdownParseHelpers, MarkdownRendererHelpers, MarkdownToken, MarkdownTokenizer } from '@tiptap/core';
import Highlight from '@tiptap/extension-highlight';
import Subscript from '@tiptap/extension-subscript';
import Superscript from '@tiptap/extension-superscript';
import { Color, TextStyle } from '@tiptap/extension-text-style';
import { z } from 'zod';
import {
  canUseHighlightShorthand,
  canUseScriptShorthand,
  canUseUnderlineShorthand,
  formatGuardedMarkOutput,
  readPreviousTokenLastChar,
} from './portableInlineSyntax';

const colorAttrs = z.object({ color: z.string().nullable().default(null) }).strict();

function contentTokens(token: MarkdownToken, helpers: MarkdownParseHelpers) {
  return helpers.parseInline(token.tokens ?? []);
}

function simpleMarkSyntax(name: 'subscript' | 'superscript', delimiter: '~' | '^') {
  const tokenizer: MarkdownTokenizer = {
    name,
    level: 'inline',
    start: source => source.indexOf(delimiter),
    tokenize(source, tokens, lexer) {
      const prevChar = readPreviousTokenLastChar(tokens);
      const pattern =
        delimiter === '~' ? /^~((?:\\[^\n]|[^~\n])+?)~/ : /^\^((?:\\[^\n]|[^\^\n])+?)\^/;
      const match = pattern.exec(source);
      if (!match) return undefined;
      const body = match[1];
      const nextChar = source[match[0].length] ?? '';
      // 与序列化写出共用唯一边界函数，防止 `^12.0.0 || ^14.0.0`、`2^n/2 ... 2^n` 等正文被误吞。
      if (!canUseScriptShorthand(delimiter, body, prevChar, nextChar)) return undefined;
      return { type: name, raw: match[0], tokens: lexer.inlineTokens(body) };
    },
  };
  return {
    markdownTokenizer: tokenizer,
    parseMarkdown: (token: MarkdownToken, helpers: MarkdownParseHelpers) => helpers.applyMark(name, contentTokens(token, helpers)),
    renderMarkdown: (node: JSONContent, helpers: MarkdownRendererHelpers) =>
      formatGuardedMarkOutput(name, helpers.renderChildren(node)),
  };
}

/** 官方 shortcode 方言保留 color；不靠 HTML/DOMParser，后台和 Renderer 得到相同正文。 */
function colorMarkSyntax(name: 'highlight' | 'textStyle') {
  const tokenizer: MarkdownTokenizer = {
    name,
    level: 'inline',
    start: source => {
      const shortcode = source.indexOf(`[${name}`);
      const plain = name === 'highlight' ? source.indexOf('==') : -1;
      return shortcode < 0 ? plain : plain < 0 ? shortcode : Math.min(shortcode, plain);
    },
    tokenize(source, tokens, lexer) {
      const shortcode = new RegExp(`^\\[${name}(?: color="([^"\\n]*)")?\\]([\\s\\S]*?)\\[/${name}\\]`).exec(source);
      if (shortcode) {
        return {
          type: name,
          raw: shortcode[0],
          attributes: { color: shortcode[1] === undefined ? null : decodeURIComponent(shortcode[1]) },
          tokens: lexer.inlineTokens(shortcode[2]),
        };
      }
      if (name !== 'highlight') return undefined;
      const prevChar = readPreviousTokenLastChar(tokens);
      const plain = /^==([^=\n]+?)==/.exec(source);
      if (!plain) return undefined;
      const body = plain[1];
      const nextChar = source[plain[0].length] ?? '';
      // 与序列化写出共用唯一边界函数，拒绝 `===` / `!==` 与含 `=` / 未闭合反引号片段。
      if (!canUseHighlightShorthand(body, prevChar, nextChar)) return undefined;
      return { type: name, raw: plain[0], attributes: { color: null }, tokens: lexer.inlineTokens(body) };
    },
  };
  return {
    markdownTokenizer: tokenizer,
    parseMarkdown: (token: MarkdownToken, helpers: MarkdownParseHelpers) => helpers.applyMark(name, contentTokens(token, helpers), colorAttrs.parse(token.attributes)),
    renderMarkdown(node: JSONContent, helpers: MarkdownRendererHelpers) {
      const attrs = colorAttrs.parse(node.attrs);
      const content = helpers.renderChildren(node);
      if (name === 'highlight' && attrs.color === null) {
        return formatGuardedMarkOutput('highlight', content);
      }
      const color = attrs.color === null ? '' : ` color="${encodeURIComponent(attrs.color)}"`;
      return `[${name}${color}]${content}[/${name}]`;
    },
  };
}

/**
 * 约束上游 `underline`（`++…++`）分词边界：
 * 上游正则 `/^(\+\+)([\s\S]+?)(\+\+)/` 会把 `Visual C++ … `Desktop development with C++`` 跨反引号吞成下划线，
 * 破坏代码片段并丢失 `++`；与序列化写出共用 `canUseUnderlineShorthand`。
 */
const portableUnderlineTokenizer: MarkdownTokenizer = {
  name: 'underline',
  level: 'inline',
  start: source => source.indexOf('++'),
  tokenize(source, tokens, lexer) {
    const prevChar = readPreviousTokenLastChar(tokens);
    const match = /^\+\+([^\n]+?)\+\+/.exec(source);
    if (!match) return undefined;
    const body = match[1];
    const nextChar = source[match[0].length] ?? '';
    if (!canUseUnderlineShorthand(body, prevChar, nextChar)) return undefined;
    return {
      type: 'underline',
      raw: match[0],
      text: body,
      tokens: lexer.inlineTokens(body),
    };
  },
};

export const PortableSubscript = Subscript.extend(simpleMarkSyntax('subscript', '~'));
export const PortableSuperscript = Superscript.extend(simpleMarkSyntax('superscript', '^'));
export const PortableTextStyle = TextStyle.extend(colorMarkSyntax('textStyle'));
export const PortableColor = Color.extend({
  addGlobalAttributes() { return (this.parent?.() ?? []).map(group => ({ ...group, attributes: { ...group.attributes, color: { ...group.attributes.color, validate: 'string|null' } } })); },
});
export const PortableHighlight = Highlight.extend({
  ...colorMarkSyntax('highlight'),
  addAttributes() { const attributes: Attributes = this.parent?.() ?? {}; return { color: { ...attributes.color, validate: 'string|null' } }; },
}).configure({ multicolor: true });

type MarkAttrs = NonNullable<JSONContent['attrs']>;

function hasMark(nodes: readonly JSONContent[], type: string): boolean {
  return nodes.some(node => node.marks?.some(mark => mark.type === type) || hasMark(node.content ?? [], type));
}

function addMissingMark(nodes: readonly JSONContent[], type: string, attrs: MarkAttrs | undefined): JSONContent[] {
  return nodes.map(node => {
    if (node.type !== 'text') return node.content ? { ...node, content: addMissingMark(node.content, type, attrs) } : node;
    const marks = node.marks ?? [];
    return marks.some(mark => mark.type === type) ? node : { ...node, marks: [...marks, attrs ? { type, attrs } : { type }] };
  });
}

/**
 * 同一种标记套在自己里面（`_外 *内* 外_`、`**外 __内__ 外**`）时只保留一层，带属性的以里层为准；
 * 同时为 `underline` 接入安全的 `++…++` 边界分词。
 * 原因：上游按语法层级逐层追加，里层文字会带上两个相同标记，ProseMirror 校验直接抛 RangeError，整篇文档打不开。
 * 递归进入组合扩展（如 StarterKit），没有解析规则的标记和没有嵌套的正文都走原来的路径。
 */
export function configurePortableNestedMarks(extension: AnyExtension): AnyExtension {
  if (extension.type === 'mark') {
    const { parseMarkdown: parse, name } = extension.config;
    // Tiptap 先按跨度决定嵌套顺序，分隔符要等相邻文字和代码围栏全部确定后再选。
    const guarded = name === 'bold' || name === 'italic' || name === 'strike' || name === 'underline';
    const syntax = guarded ? {
      ...(name === 'underline' ? { markdownTokenizer: portableUnderlineTokenizer } : {}),
      renderMarkdown: (node: JSONContent, helpers: MarkdownRendererHelpers) =>
        formatGuardedMarkOutput(name, helpers.renderChildren(node)),
    } : {};
    if (!parse) return guarded ? extension.configure().extend(syntax) : extension;
    return extension.configure().extend({
      ...syntax,
      parseMarkdown(token: MarkdownToken, helpers: MarkdownParseHelpers) {
        // 上游部分标记（如下划线）的解析规则从 this.name 取自己的名字，不能脱离扩展单独调用。
        const result = parse.call({ name }, token, helpers);
        if (Array.isArray(result) || !('mark' in result)) return result;
        const content = result.content ?? [];
        return hasMark(content, result.mark) ? addMissingMark(content, result.mark, result.attrs) : result;
      },
    });
  }
  if (extension.type === 'extension' && typeof extension.config.addExtensions === 'function') {
    return extension.configure().extend({
      addExtensions() {
        return (this.parent?.() ?? []).map(child => configurePortableNestedMarks(child));
      },
    });
  }
  return extension;
}

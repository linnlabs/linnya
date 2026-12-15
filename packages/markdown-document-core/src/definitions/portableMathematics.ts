import type { Attributes, JSONContent, MarkdownParseHelpers, MarkdownRendererHelpers, MarkdownToken, MarkdownTokenizer } from '@tiptap/core';
import { BlockMath, InlineMath } from '@tiptap/extension-mathematics';
import { markdownMathOptions } from './markdownMathOptions';
import { hasBalancedBackticks } from './portableCode';
export { markdownMathOptions } from './markdownMathOptions';

function findBlockMathStart(source: string): number {
  // 块级公式只允许在行首触发；若用 `source.indexOf('$$')`，行内 `` `$$` `` 会把整段从行中劈开，
  // 导致 marked 强行补换行、行内代码每次读写不断多空格，甚至把 `` `$$...$$` `` 拆成块公式破坏后文。
  const match = /(?:^|\n)\$\$/.exec(source);
  if (!match) return -1;
  return match[0].startsWith('\n') ? match.index + 1 : match.index;
}

function mathMarkdown(name: 'inlineMath' | 'blockMath') {
  const block = name === 'blockMath';
  const tokenizer: MarkdownTokenizer = {
    name,
    level: block ? 'block' : 'inline',
    start: source => {
      if (block) return findBlockMathStart(source);
      const dollar = source.indexOf('$');
      const empty = source.indexOf('[inlineMath latex="');
      return dollar < 0 ? empty : empty < 0 ? dollar : Math.min(dollar, empty);
    },
    tokenize(source, tokens) {
      if (!block) {
        const encoded = /^\[inlineMath latex="([^"\n]*)"\]/.exec(source);
        if (encoded) return { type: name, raw: encoded[0], latex: decodeURIComponent(encoded[1]) };
        const previousRaw = tokens.length > 0 && typeof tokens[tokens.length - 1]?.raw === 'string'
          ? String(tokens[tokens.length - 1].raw)
          : '';
        if (previousRaw.endsWith('$')) return undefined;
        // 沿用 Pandoc/GFM 行内公式边界：起止 `$` 紧邻处不允许空白、结尾 `$` 后不紧跟 ASCII 字母/数字，
        // 且不跨未闭合反引号，防止 `$merge and $patch`、`$5 and $10` 被误当公式吞掉 `$`。
        const match = /^\$(?!\$|\s)((?:\\[^\n]|[^$\\\n])+?)\$(?!\$|[0-9a-zA-Z])/.exec(source);
        if (!match) return undefined;
        const body = match[1];
        if (/\s$/.test(body) || !hasBalancedBackticks(body)) return undefined;
        return { type: name, raw: match[0], latex: body.trim() };
      }
      // 官方正则将 `\$` 当作结束符；保留 TeX 转义，并要求结束 `$$` 位于行尾或输入末尾。
      const match = /^\$\$((?:\\[\s\S]|(?!\$\$)[^\\])*)\$\$[ \t]*(?=\n|$)/.exec(source);
      return match ? { type: name, raw: match[0], latex: match[1].trim() } : undefined;
    },
  };
  return {
    markdownTokenizer: tokenizer,
    parseMarkdown(token: MarkdownToken, helpers: MarkdownParseHelpers) {
      const latex: unknown = token.latex;
      if (typeof latex !== 'string') throw new Error('markdown_math_source_invalid');
      return helpers.createNode(name, { latex });
    },
    renderMarkdown(node: JSONContent, _helpers: MarkdownRendererHelpers) {
      const latex: unknown = node.attrs?.latex;
      if (typeof latex !== 'string') throw new Error('markdown_math_source_invalid');
      if (block) return `$$\n${latex}\n$$`;
      // 空行内公式和换行不能由 $…$ 无损表达，使用同一纯 tokenizer 的显式身份形态。
      return !latex.trim() || latex.includes('\n') ? `[inlineMath latex="${encodeURIComponent(latex)}"]` : `$${latex}$`;
    },
  };
}
export const PortableInlineMath = InlineMath.extend({
  ...mathMarkdown('inlineMath'),
  addAttributes() { const attributes: Attributes = this.parent?.() ?? {}; return { latex: { ...attributes.latex, validate: 'string' } }; },
}).configure({ katexOptions: { ...markdownMathOptions, displayMode: false } });
export const PortableBlockMath = BlockMath.extend({
  ...mathMarkdown('blockMath'),
  addAttributes() { const attributes: Attributes = this.parent?.() ?? {}; return { latex: { ...attributes.latex, validate: 'string' } }; },
}).configure({ katexOptions: { ...markdownMathOptions, displayMode: true } });

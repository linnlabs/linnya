import { Node } from '@tiptap/core';

function trimTrailingNewlines(source: unknown): string {
  return typeof source === 'string' ? source.replace(/\n+$/, '') : '';
}

/** HTML 源文保留在正文中；默认投影显示转义后的原文，不执行或插入不可信 HTML。 */
export const MarkdownHtmlBlock = Node.create({
  name: 'fileHtmlBlock', group: 'block', atom: true,
  addAttributes: () => ({ source: { default: '' } }),
  parseHTML: () => [{ tag: 'pre[data-markdown-html]', getAttrs: element => ({ source: element.textContent ?? '' }) }],
  renderHTML: ({ node }) => ['pre', { 'data-markdown-html': '' }, typeof node.attrs.source === 'string' ? node.attrs.source : ''],
  markdownTokenName: 'html',
  // marked 的顶层 html token.raw 常带尾随 `\n\n`；去掉块尾换行避免与块间分隔符叠加出多余空行。
  parseMarkdown: (token, helpers) => helpers.createNode('fileHtmlBlock', { source: trimTrailingNewlines(token.raw) }),
  renderMarkdown: node => trimTrailingNewlines(node.attrs?.source),
});

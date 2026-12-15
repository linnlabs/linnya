import type { AnyExtension, JSONContent, MarkdownRendererHelpers } from '@tiptap/core';
import { TableKit, renderTableToMarkdown } from '@tiptap/extension-table';

/**
 * 匹配竖线前紧跟奇数个反斜杠的模式（如 LaTeX 范数 `\|x\|`）。
 * 原因：marked 的 GFM 表格切分把偶数个反斜杠前的 `|` 当作列分隔符（`\\|` 会直接拆列），
 * 而把奇数个反斜杠前的 `\|` 还原为 `|` 后只剩偶数个反斜杠，无法无损还原单个 `\|`。
 * 表格单元格里遇到这类行内公式时改用本包已有的 `[inlineMath latex="…"]` 显式形态，
 * 普通 `$|x|$` 仍按 GFM 写成 `$\|x\|$`。
 */
const ODD_BACKSLASH_BEFORE_PIPE = /(?:^|[^\\])(?:\\\\)*\\\|/;

function needsEncodedTableMath(node: JSONContent): boolean {
  if (node.type === 'inlineMath') {
    const latex = typeof node.attrs?.latex === 'string' ? node.attrs.latex : '';
    return latex.trim().length > 0 && !latex.includes('\n') && ODD_BACKSLASH_BEFORE_PIPE.test(latex);
  }
  return Array.isArray(node.content) && node.content.some(needsEncodedTableMath);
}

function createPlaceholderToken(rawJson: string): string {
  let token = '\uE010TABLEMATH';
  while (rawJson.includes(token)) {
    token += 'X';
  }
  return token;
}

function prepareTableMathNodes(
  node: JSONContent,
  tokenPrefix: string,
  replacements: Map<string, string>,
): JSONContent {
  if (node.type === 'inlineMath') {
    const latex = typeof node.attrs?.latex === 'string' ? node.attrs.latex : '';
    if (latex.trim().length > 0 && !latex.includes('\n') && ODD_BACKSLASH_BEFORE_PIPE.test(latex)) {
      const placeholder = `${tokenPrefix}${replacements.size}\uE011`;
      replacements.set(placeholder, `[inlineMath latex="${encodeURIComponent(latex)}"]`);
      return {
        type: 'text',
        text: placeholder,
        ...(node.marks ? { marks: node.marks } : {}),
      };
    }
    return node;
  }
  if (!Array.isArray(node.content)) return node;
  let changed = false;
  const nextContent = node.content.map(child => {
    const prepared = prepareTableMathNodes(child, tokenPrefix, replacements);
    if (prepared !== child) changed = true;
    return prepared;
  });
  return changed ? { ...node, content: nextContent } : node;
}

function restoreTableMathPlaceholders(
  text: string,
  replacements: ReadonlyMap<string, string>,
): string {
  if (replacements.size === 0) return text;
  let result = text;
  for (const [placeholder, encoded] of replacements) {
    result = result.split(placeholder).join(encoded);
  }
  return result;
}

function escapeCellPipes(text: string): string {
  return text.replace(/\|/g, '\\|');
}

function renderPortableTableToMarkdown(
  node: JSONContent,
  helpers: MarkdownRendererHelpers,
): string {
  const replacements = new Map<string, string>();
  const preparedNode = needsEncodedTableMath(node)
    ? prepareTableMathNodes(node, createPlaceholderToken(JSON.stringify(node)), replacements)
    : node;

  // 上游 @tiptap/extension-table 渲染单元格时不转义 `|`；在单元格出口统一按 GFM 写成 `\|`，
  // 覆盖普通文本、行内代码、链接、行内公式、文档引用、图片说明等全部单元格内节点。
  const escapeAndRestore = (rendered: string): string =>
    restoreTableMathPlaceholders(escapeCellPipes(rendered), replacements);
  const renderChild = helpers.renderChild;
  const cellHelpers: MarkdownRendererHelpers = {
    ...helpers,
    renderChildren: (nodes, separator) =>
      escapeAndRestore(helpers.renderChildren(nodes, separator)),
    ...(renderChild
      ? {
          renderChild: (childNode, childIndex) =>
            escapeAndRestore(renderChild(childNode, childIndex)),
        }
      : {}),
  };
  return renderTableToMarkdown(preparedNode, cellHelpers);
}

/**
 * 便携 Markdown 表格扩展：复用官方 TableKit 的 schema、解析与对齐，仅补齐单元格竖线转义。
 */
export const PortableTableKit: AnyExtension = TableKit.configure().extend({
  addExtensions() {
    const children = this.parent?.() ?? [];
    return children.map(child => {
      if (child.name !== 'table') return child;
      return child.configure().extend({
        renderMarkdown(node: JSONContent, helpers: MarkdownRendererHelpers) {
          return renderPortableTableToMarkdown(node, helpers);
        },
      });
    });
  },
});

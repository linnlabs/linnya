import type {
  AnyExtension,
  JSONContent,
  MarkdownParseHelpers,
  MarkdownRendererHelpers,
  MarkdownToken,
} from '@tiptap/core';
import { TableKit, renderTableToMarkdown } from '@tiptap/extension-table';
import { isRecord } from '@linnya/foundation';
import { preprocessInlineImageHtmlTokens, splitInlineTokensIntoBlocks } from './portableImageBlocks';

/**
 * 匹配竖线前紧跟奇数个反斜杠的模式（如 LaTeX 范数 `\|x\|`）。
 * 原因：marked 的 GFM 表格切分把偶数个反斜杠前的 `|` 当作列分隔符（`\\|` 会直接拆列），
 * 而把奇数个反斜杠前的 `\|` 还原为 `|` 后只剩偶数个反斜杠，无法无损还原单个 `\|`。
 * 表格单元格里遇到这类行内公式时改用本包已有的 `[inlineMath latex="…"]` 显式形态，
 * 普通 `$|x|$` 仍按 GFM 写成 `$\|x\|$`。
 */
const ODD_BACKSLASH_BEFORE_PIPE = /(?:^|[^\\])(?:\\\\)*\\\|/;
const TABLE_CELL_BR_HTML = /^<br\s*\/?>$/i;

type TableCellAlign = 'left' | 'right' | 'center';

function normalizeTableCellAlign(value: unknown): TableCellAlign | null {
  if (value === 'left' || value === 'right' || value === 'center') return value;
  return null;
}

function isBrHtmlToken(token: MarkdownToken): boolean {
  if (token.type !== 'html') return false;
  const raw = typeof token.raw === 'string' ? token.raw : typeof token.text === 'string' ? token.text : '';
  return TABLE_CELL_BR_HTML.test(raw.trim());
}

/**
 * 把行内格式 token 内部嵌套的 `<br>` 转成官方 `br` token。
 * 原因：`@tiptap/markdown` 默认只在浏览器存在 DOMParser 时把 `<br>` 解析为 hardBreak，
 * Node 侧会落成字面文本 `"<br>"`；在 token 层直接统一可保证两端结果一致。
 */
function normalizeNestedBrTokens(tokens: readonly MarkdownToken[]): MarkdownToken[] {
  return tokens.map(token => {
    if (isBrHtmlToken(token)) {
      return { type: 'br', raw: '  \n' };
    }
    if (Array.isArray(token.tokens)) {
      return { ...token, tokens: normalizeNestedBrTokens(token.tokens) };
    }
    return token;
  });
}

/**
 * 按单元格顶层 `<br>` 把 marked 词法拆分成逻辑块。
 * 原因：`renderTableToMarkdown` 用 `<br>` 连接单元格里的多个块级子节点（如文字段与图片、多个段落），
 * 而字面文本中的 `<br>` 会被转义为 `&lt;br&gt;` 并进入 `text` token，不会与 `html` token 混淆。
 */
function splitCellTokensByBr(tokens: readonly MarkdownToken[]): MarkdownToken[][] {
  const segments: MarkdownToken[][] = [[]];
  for (const token of tokens) {
    if (isBrHtmlToken(token)) {
      segments.push([]);
      continue;
    }
    segments[segments.length - 1].push(
      Array.isArray(token.tokens)
        ? { ...token, tokens: normalizeNestedBrTokens(token.tokens) }
        : token,
    );
  }
  return segments;
}

function readCellTokens(cell: unknown): MarkdownToken[] {
  if (!isRecord(cell) || !Array.isArray(cell.tokens)) return [];
  return cell.tokens.filter((item): item is MarkdownToken => isRecord(item));
}

function parsePortableTableCell(
  cell: unknown,
  cellType: 'tableHeader' | 'tableCell',
  columnAlignment: unknown,
  helpers: MarkdownParseHelpers,
): JSONContent {
  const cellAlign = isRecord(cell) ? cell.align : undefined;
  const align = normalizeTableCellAlign(columnAlignment ?? cellAlign);
  const attrs = align ? { align } : {};
  const segments = splitCellTokensByBr(preprocessInlineImageHtmlTokens(readCellTokens(cell)));
  const wrapParagraph = (content: JSONContent[]) => ({ type: 'paragraph', content });
  const blocks = segments.flatMap(segment =>
    splitInlineTokensIntoBlocks(segment, helpers, wrapParagraph),
  );
  return helpers.createNode(
    cellType,
    attrs,
    blocks.length > 0 ? blocks : [{ type: 'paragraph', content: [] }],
  );
}

function parsePortableTableFromMarkdown(
  token: MarkdownToken,
  helpers: MarkdownParseHelpers,
): JSONContent {
  const rows: JSONContent[] = [];
  const rawAlign: unknown = token.align;
  const alignments: readonly unknown[] = Array.isArray(rawAlign) ? rawAlign : [];
  const rawHeader: unknown = token.header;
  if (Array.isArray(rawHeader)) {
    const headerCells = rawHeader.map((cell, index) =>
      parsePortableTableCell(cell, 'tableHeader', alignments[index], helpers),
    );
    rows.push(helpers.createNode('tableRow', {}, headerCells));
  }
  const rawRows: unknown = token.rows;
  if (Array.isArray(rawRows)) {
    for (const row of rawRows) {
      if (!Array.isArray(row)) continue;
      const bodyCells = row.map((cell, index) =>
        parsePortableTableCell(cell, 'tableCell', alignments[index], helpers),
      );
      rows.push(helpers.createNode('tableRow', {}, bodyCells));
    }
  }
  return helpers.createNode('table', undefined, rows);
}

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
  // 上游 `renderTableToMarkdown` 首尾各带一个 `\n`，在相邻表格或列表项内与块分隔符叠加出多余空行并破坏往返。
  return renderTableToMarkdown(preparedNode, cellHelpers).replace(/^\n+|\n+$/g, '');
}

/**
 * 便携 Markdown 表格扩展：复用官方 TableKit 的 schema 与对齐，补齐单元格竖线转义以及
 * 图片与 `<br>` 多段内容的无 DOM 往返解析。
 */
export const PortableTableKit: AnyExtension = TableKit.configure().extend({
  addExtensions() {
    const children = this.parent?.() ?? [];
    return children.map(child => {
      if (child.name !== 'table') return child;
      return child.configure().extend({
        parseMarkdown(token: MarkdownToken, helpers: MarkdownParseHelpers) {
          return parsePortableTableFromMarkdown(token, helpers);
        },
        renderMarkdown(node: JSONContent, helpers: MarkdownRendererHelpers) {
          return renderPortableTableToMarkdown(node, helpers);
        },
      });
    });
  },
});

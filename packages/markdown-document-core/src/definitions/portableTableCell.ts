/**
 * 表格单元格里 Markdown 能完整表达的块类型。
 * 原因：GFM 表格单元格只承载行内内容，列表、代码块、公式块、引用、标题等写出时会压成文字和 `<br>`，
 * 读回无法保持原结构。编辑限制与 Agent 写回保护都以这份名单为准。
 */
export const PORTABLE_MARKDOWN_TABLE_CELL_BLOCK_TYPES = ['paragraph', 'image'] as const;

const portableTableCellBlockTypes: ReadonlySet<string> = new Set(
  PORTABLE_MARKDOWN_TABLE_CELL_BLOCK_TYPES
);

export function isPortableMarkdownTableCellBlock(type: string): boolean {
  return portableTableCellBlockTypes.has(type);
}

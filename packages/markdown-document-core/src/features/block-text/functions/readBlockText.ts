import { DOCUMENT_COMMENT_INLINE_ATOM } from '@app/schemas';
import { WORKSPACE_INLINE_BLOCK_TYPES } from '../../../definitions/workspaceInlineBlocks';
import { documentNodeType, forEachDocumentChild, type DocumentTreeNode } from '../../../functions/documentTree';

function readLine(block: DocumentTreeNode): string {
  let line = '';
  forEachDocumentChild(block, child => {
    const type = documentNodeType(child);
    if (type === 'text') line += child.text ?? '';
    else line += type === 'hardBreak' ? '\n' : DOCUMENT_COMMENT_INLINE_ATOM;
  });
  return line;
}

/**
 * 一个根块里可以被选中评论的文字，评论的 `quote` 就按它的 UTF-16 下标记位置。
 *
 * 编辑器（ProseMirror 节点）写评论，后端（JSON）核对原文还在不在，两边必须取出一模一样的文字，所以只有这一份：
 * 文字原样，换行是 `\n`，行内引用、公式等其他行内节点各占一位；表格等有多个文字块的，按出现顺序用 `\n` 连接，
 * 空单元格也占一行。
 *
 * 代码、HTML、图片、图表、公式块没有可选的文字，返回 null，只能评论整块；空段落返回空字符串。
 */
export function readBlockText(root: DocumentTreeNode): string | null {
  const lines: string[] = [];
  const visit = (node: DocumentTreeNode): void => {
    if (WORKSPACE_INLINE_BLOCK_TYPES.has(documentNodeType(node))) {
      lines.push(readLine(node));
      return;
    }
    forEachDocumentChild(node, visit);
  };
  visit(root);
  return lines.length === 0 ? null : lines.join('\n');
}

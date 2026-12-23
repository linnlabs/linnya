import type { WorkspaceNode } from '../../../definitions/workspaceTree';
import type { FileTreeRow } from '../definitions/fileTreeRows';

/** 32px 的行加外边距，与 .workspace-sidebar-row 一致：顶层行上下各 1px，连续的子级行之间只留 1px。 */
const ROW_HEIGHT = 34;
const NESTED_ROW_HEIGHT = 33;

/** 把展开的树拍平成界面上的一列行。高度是固定的，每行位置直接累加，不逐行测量。 */
export function layoutFileTreeRows(tree: readonly WorkspaceNode[]): FileTreeRow[] {
  const rows: FileTreeRow[] = [];
  const visit = (nodes: readonly WorkspaceNode[], parentFolder: WorkspaceNode | null): void => {
    nodes.forEach((node, index) => {
      const isFolder = node.type === 'folder';
      const dropFolder = isFolder && !node.isVirtual ? node : parentFolder;
      const previous = rows[rows.length - 1];
      const isBetweenNested = previous !== undefined && previous.node.depth > 0 && node.depth > 0;
      const top = previous ? previous.top + (isBetweenNested ? NESTED_ROW_HEIGHT : ROW_HEIGHT) : 0;
      rows.push({ node, position: index + 1, setSize: nodes.length, dropFolder, top });
      if (isFolder && node.isExpanded) visit(node.children ?? [], dropFolder);
    });
  };
  visit(tree, null);
  return rows;
}

export function fileTreeHeight(rows: readonly FileTreeRow[]): number {
  const last = rows[rows.length - 1];
  return last ? last.top + ROW_HEIGHT : 0;
}

/**
 * 树变动后该滚动到哪里，才能让眼前的行留在原处：Agent 在上方的目录里新建文件时，正在看的内容不应该往下跳。
 * 停在最顶端时不处理，新条目照常把后面的推下去。
 * 比较视野里的前两行，取移动较小的：第一行自己因改名换了位置时，不跟着它跑。
 */
export function scrollTopKeepingRowsInPlace(
  previous: readonly FileTreeRow[],
  next: readonly FileTreeRow[],
  scrollTop: number,
): number {
  if (scrollTop <= 0) return scrollTop;
  const nextTops = new Map(next.map(row => [row.node.id, row.top]));
  const shifts = previous.filter(row => row.top + NESTED_ROW_HEIGHT > scrollTop).slice(0, 2).flatMap(row => {
    const top = nextTops.get(row.node.id);
    return top === undefined ? [] : [top - row.top];
  });
  return scrollTop + (shifts.sort((a, b) => Math.abs(a) - Math.abs(b))[0] ?? 0);
}

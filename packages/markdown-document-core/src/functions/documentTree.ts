/**
 * 遍历正文只需要的最小节点视图。前端 ProseMirror 节点与后端持久化 JSON 节点都能直接作为入参：
 * ProseMirror 的 `type` 是带 `name` 的 NodeType、子节点通过 Fragment.forEach 遍历；
 * JSON 的 `type` 是字符串、子节点在 content 数组里。两端共用同一份遍历，字数、评论位置才对得上。
 */
export interface DocumentTreeNode {
  readonly type: string | { readonly name: string };
  readonly text?: string | null;
  readonly attrs?: Readonly<Record<string, unknown>> | null;
  readonly content?:
    | readonly DocumentTreeNode[]
    | { forEach(callback: (node: DocumentTreeNode) => void): void };
}

export function documentNodeType(node: DocumentTreeNode): string {
  return typeof node.type === 'string' ? node.type : node.type.name;
}

export function forEachDocumentChild(
  node: DocumentTreeNode,
  visit: (child: DocumentTreeNode) => void,
): void {
  const content = node.content;
  if (!content) return;
  if (Array.isArray(content)) {
    for (const child of content) visit(child);
    return;
  }
  content.forEach(child => visit(child));
}

import type { ParsedNode } from 'stream-markdown-parser';

/**
 * 上游能确认稳定的块直接沿用原对象。重建的块即使原文不变，晚到的链接定义
 * 或流结束也可能改写子节点。只有结构仍相同，才保留旧引用让 Vue 跳过更新。
 */
export function reconcileStreamingMarkdownNodes(input: {
  readonly previousMarkdown: string;
  readonly nextMarkdown: string;
  readonly previousNodes: readonly ParsedNode[];
  readonly nextNodes: readonly ParsedNode[];
}): ParsedNode[] {
  if (!input.nextMarkdown.startsWith(input.previousMarkdown)) {
    return [...input.nextNodes];
  }

  return input.nextNodes.map((node, index) => {
    const previous = input.previousNodes[index];
    if (previous === node) return previous;
    if (!previous || previous.type !== node.type || previous.raw !== node.raw) {
      return node;
    }
    return JSON.stringify(previous) === JSON.stringify(node) ? previous : node;
  });
}

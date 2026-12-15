import type { ParsedNode } from 'stream-markdown-parser';

/**
 * 流式正文只会在尾部追加时，复用 raw 完全一致的顶层 AST 节点。
 *
 * 解析器仍可完整理解 Markdown；渲染层则能让已经封口的段落、列表和代码块保持
 * 对象 identity，使 Vue 跳过这些稳定子树，只更新仍在增长或被重新解释的尾块。
 * 非追加更新（编辑、重试替换、最终纠正）不复用，避免旧节点遮蔽真实语义变化。
 *
 * 正文从“流式”变成“已写完”时，最后一个顶层块的 raw 可能没变、内容却不同：
 * 解析器只在整段正文的最末尾按“正在打字”显示半成品标记（如未闭合的 `**` 先显示为加粗），
 * 写完后要按原文显示。所以这一刻最后一块只有结构完全相同才复用。
 */
export function reconcileStreamingMarkdownNodes(input: {
  readonly previousMarkdown: string;
  readonly nextMarkdown: string;
  readonly previousNodes: readonly ParsedNode[];
  readonly nextNodes: readonly ParsedNode[];
  /** 上一次解析时正文是否仍在流式增长，而这一次已经写完。 */
  readonly contentJustCompleted: boolean;
}): ParsedNode[] {
  if (!input.nextMarkdown.startsWith(input.previousMarkdown)) {
    return [...input.nextNodes];
  }

  const previousTailIndex = input.previousNodes.length - 1;
  return input.nextNodes.map((node, index) => {
    const previous = input.previousNodes[index];
    if (previous?.type !== node.type || previous.raw !== node.raw) return node;
    if (input.contentJustCompleted && index === previousTailIndex) {
      return JSON.stringify(previous) === JSON.stringify(node) ? previous : node;
    }
    return previous;
  });
}

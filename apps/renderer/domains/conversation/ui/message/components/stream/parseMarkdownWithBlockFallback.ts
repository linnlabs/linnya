import type { ParsedNode } from 'stream-markdown-parser';

export interface MarkdownParseFailure {
  readonly error: unknown;
  /** 单独解析仍然出错、退回原文显示的块数。 */
  readonly failedBlocks: number;
  readonly totalBlocks: number;
}

/**
 * 解析一条消息的 Markdown；整条解析出错时，按块逐个重解析，只有仍然出错的块按原文显示。
 *
 * 为什么放在这里：解析器的缺陷要在解析器里从根上修，这里只是对话展示的边界兜底——
 * 一个块解析抛错，不能让整条消息（虚拟列表里还会连带估高）变成空白。
 * `parseBlock` 的第二个参数表示是不是最后一块：流式中只有最后一块可能还在增长。
 */
export function parseMarkdownWithBlockFallback(
  markdown: string,
  parseBlock: (markdown: string, isLastBlock: boolean) => ParsedNode[],
  onFailure: (failure: MarkdownParseFailure) => void,
): ParsedNode[] {
  try {
    return parseBlock(markdown, true);
  } catch (error) {
    const blocks = splitMarkdownBlocks(markdown);
    let failedBlocks = 0;
    const nodes = blocks.flatMap((block, index) => {
      try {
        return parseBlock(block, index === blocks.length - 1);
      } catch {
        failedBlocks += 1;
        return [plainTextParagraph(block)];
      }
    });
    onFailure({ error, failedBlocks, totalBlocks: blocks.length });
    return nodes;
  }
}

/**
 * 按空行切块，代码围栏内的空行不切。只用于出错后的兜底：
 * 跨块的写法（引用式链接定义、脚注）在兜底时会失去关联，按原文显示可以接受。
 */
function splitMarkdownBlocks(markdown: string): string[] {
  const blocks: string[] = [];
  let current: string[] = [];
  let fence: string | null = null;
  for (const line of markdown.split('\n')) {
    const marker = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (marker && (fence === null || (marker[0] === fence[0] && marker.length >= fence.length)))
      fence = fence === null ? marker : null;
    if (fence === null && !line.trim()) {
      if (current.length) blocks.push(current.join('\n'));
      current = [];
      continue;
    }
    current.push(line);
  }
  if (current.length) blocks.push(current.join('\n'));
  return blocks;
}

function plainTextParagraph(block: string): ParsedNode {
  const children = block.split('\n').flatMap((line, index): ParsedNode[] => [
    ...(index > 0 ? [{ type: 'hardbreak', raw: '\n' } satisfies ParsedNode] : []),
    { type: 'text', content: line, raw: line },
  ]);
  return { type: 'paragraph', raw: block, children };
}

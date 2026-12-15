import type { MarkdownToken } from '../../types'

/**
 * 流式文末：整段正文最后一个文字 token。
 *
 * 为什么需要它：流式过程中只有文末那一小段可能是“还没写完的标记”（例如刚打出的 `**注`、
 * 末尾半个 `*`）。只有这里可以先按半成品显示，其余位置都已经写完，必须按原文显示，
 * 否则 `2**32`、`apps/renderer/**` 这类正常文字会被改坏。
 *
 * 用对象身份登记，而不是改 token 的 `meta`：其他解析步骤会读写 `meta`，不应混入流式状态。
 */
const streamingTailTokens = new WeakSet<object>()

/**
 * 在 markdown-it 解析出的块级 token 里找到文末的文字 token 并登记。
 * 文末之后只能是闭合 token（段落、列表项、引用、表格的收尾）；
 * 若最后一个块是代码块、分隔线等，文末就没有可续写的文字，不登记。
 */
export function markStreamingTail(tokens: readonly MarkdownToken[]): void {
  for (let index = tokens.length - 1; index >= 0; index--) {
    const token = tokens[index]
    if (token.nesting === -1)
      continue
    if (token.type !== 'inline')
      return
    const children = token.children ?? []
    const last = children[children.length - 1]
    if (last?.type === 'text')
      streamingTailTokens.add(last)
    return
  }
}

export function isStreamingTail(token: MarkdownToken): boolean {
  return streamingTailTokens.has(token)
}

/** 由文末 token 拆出来、仍在最后的那一部分，同样处在文末。 */
export function markAsStreamingTail(token: MarkdownToken): MarkdownToken {
  streamingTailTokens.add(token)
  return token
}

export function inheritStreamingTail(from: MarkdownToken, to: MarkdownToken): MarkdownToken {
  return streamingTailTokens.has(from) ? markAsStreamingTail(to) : to
}

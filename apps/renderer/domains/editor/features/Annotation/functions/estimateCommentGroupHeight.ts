import type { DocumentCommentThread } from '@app/schemas'
import { COMMENT_GROUP_FOLD_LIMIT } from '@/domains/comments'

/** 卡片里各部分的高度，从样式变量和字体读出，不在这里另写一份数字。 */
export interface CommentCardMetrics {
  readonly cardPadding: number
  readonly footnoteLine: number
  readonly bodyLine: number
  readonly lineGap: number
  readonly quoteGap: number
  readonly groupPadding: number
  readonly rowHeight: number
  readonly foldHeight: number
  /** 评论正文的预览在卡片里排成几行，最多两行。 */
  countBodyLines(body: string): number
}

/**
 * 还没显示过的一组卡片有多高。
 *
 * 只挂看得见的几组，其余的高度要先算准：算错了，往回滚时上面那组一挂上，已经在看的卡片就会跳。
 * 收起的卡片只有固定几行，行数算得出来；挂上以后以实测为准。
 */
export function estimateCommentGroupHeight(
  threads: readonly DocumentCommentThread[], expanded: boolean, metrics: CommentCardMetrics,
  /** 唯一的那条正在给 Agent 处理或没处理成：状态占用“几条回复”那一行，没有回复时多出一行。 */
  hasAgentRun = false,
): number {
  const [thread] = threads
  if (!thread) return 0
  if (threads.length > 1) {
    const folded = !expanded && threads.length > COMMENT_GROUP_FOLD_LIMIT
    return metrics.groupPadding + metrics.rowHeight * (folded ? COMMENT_GROUP_FOLD_LIMIT : threads.length)
      + (folded ? metrics.foldHeight : 0)
  }
  return metrics.cardPadding + metrics.footnoteLine + metrics.lineGap + metrics.bodyLine * metrics.countBodyLines(thread.body)
    + (thread.replies.length > 0 || hasAgentRun ? metrics.lineGap + metrics.footnoteLine : 0)
    + (thread.anchor === 'current' ? 0 : metrics.quoteGap + metrics.footnoteLine)
}

import { markdownToPlainText } from '@linnya/markdown-document-core/plain-text'
import type { CommentCardMetrics } from '../functions/estimateCommentGroupHeight'

/** `.comment-group__fold` 的高度和原文引用下划线的粗细，评论样式里没有对应的变量。 */
const FOLD_HEIGHT = 26
const QUOTE_UNDERLINE = 1.5
/** 只要分清一行还是两行，再长也不用量完。 */
const MEASURED_LENGTH = 200

/** 从卡片列上读出评论卡片的尺寸，字体用卡片实际的字体，才能算准正文预览占几行。 */
export function readCommentCardMetrics(column: HTMLElement, columnWidth: number): CommentCardMetrics {
  const style = getComputedStyle(column)
  const size = (name: string) => Number.parseFloat(style.getPropertyValue(name)) || 0
  const context = document.createElement('canvas').getContext('2d')
  if (context) context.font = `${style.fontWeight} ${style.getPropertyValue('--font-size-body')} ${style.fontFamily}`
  const textWidth = columnWidth - size('--space-3') * 2
  const lines = new Map<string, number>()
  return {
    cardPadding: size('--space-2-5') * 2,
    footnoteLine: size('--line-height-footnote'),
    bodyLine: size('--line-height-body'),
    lineGap: size('--space-0-5'),
    quoteGap: size('--space-1') + QUOTE_UNDERLINE,
    groupPadding: size('--space-1') * 2,
    rowHeight: size('--control-height-sm'),
    foldHeight: FOLD_HEIGHT,
    countBodyLines: body => {
      const known = lines.get(body)
      if (known) return known
      const text = markdownToPlainText(body).slice(0, MEASURED_LENGTH)
      const count = (context?.measureText(text).width ?? 0) > textWidth ? 2 : 1
      lines.set(body, count)
      return count
    },
  }
}

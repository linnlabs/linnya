import {
  COMMENT_COLUMN_GAP,
  COMMENT_COLUMN_SWITCH_BACK_HYSTERESIS,
  COMMENT_COLUMN_TRAILING_MARGIN,
  COMMENT_HANDLE_RIGHT_OFFSET,
  type CommentSurface,
} from '../definitions/commentSurface'
import type { CommentDisplayMode } from '@/domains/comments'

export function resolveCommentSurface(input: {
  readonly display: CommentDisplayMode
  readonly listOpen: boolean
  readonly columnFits: boolean
}): CommentSurface {
  if (input.display === 'hidden') return { column: false, icons: false, popover: false, marks: 'active' }
  if (input.listOpen) return { column: false, icons: true, popover: false, marks: 'all' }
  const column = input.display === 'cards' && input.columnFits
  return { column, icons: !column, popover: !column, marks: 'all' }
}

/** 列宽随文档窗格分三档。按窗格不按视口：右栏、侧栏打开时窗格远比视口窄。 */
export function resolveCommentColumnWidth(paneWidth: number): number {
  if (paneWidth > 1200) return 250
  if (paneWidth > 1024) return 230
  return 210
}

/** 窗格放不放得下这一列：列的右缘要落在窗格内，不让卡片把窗格撑出横向滚动。 */
export function doesCommentColumnFit(input: {
  /** 文档窗格可见宽度（滚动容器的 clientWidth）。 */
  readonly paneWidth: number
  /** 正文根块右边界距窗格内容左沿的距离。 */
  readonly contentRight: number
  readonly columnWidth: number
  readonly fitted: boolean
}): boolean {
  const requiredWidth = input.contentRight + COMMENT_HANDLE_RIGHT_OFFSET + COMMENT_COLUMN_GAP
    + input.columnWidth + COMMENT_COLUMN_TRAILING_MARGIN
  return input.paneWidth >= requiredWidth + (input.fitted ? 0 : COMMENT_COLUMN_SWITCH_BACK_HYSTERESIS)
}

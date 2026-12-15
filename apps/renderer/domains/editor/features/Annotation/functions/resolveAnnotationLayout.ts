import {
  ANNOTATION_COLUMN_TRAILING_MARGIN,
  ANNOTATION_HANDLE_RIGHT_OFFSET,
  ANNOTATION_LAYOUT_SWITCH_BACK_HYSTERESIS,
  ANNOTATION_PANEL_GAP,
  type AnnotationHandleSummaryView,
  type AnnotationLayoutMode,
} from '../definitions/annotationLayout'

/**
 * 批注列的宽度随文档窗格宽度分三档。
 *
 * 中文说明：原来按视口宽度（媒体查询）分档，右栏、侧栏打开时窗格远比视口窄，
 * 分档会落错。这里改为按窗格宽度，阈值沿用原来的 1200 / 1024。
 */
export function resolveAnnotationColumnWidth(paneWidth: number): number {
  if (paneWidth > 1200) return 250
  if (paneWidth > 1024) return 230
  return 210
}

export interface ResolveAnnotationLayoutModeInput {
  /** 文档窗格可见宽度（滚动容器的 clientWidth）。 */
  readonly paneWidth: number
  /** 正文根块右边界距窗格内容左沿的距离。 */
  readonly contentRight: number
  /** 批注列宽度，见 resolveAnnotationColumnWidth。 */
  readonly columnWidth: number
  readonly previousMode: AnnotationLayoutMode
}

/**
 * 判断批注该排成列还是收成卡片：列的右缘要落在窗格内。
 *
 * 中文说明：按窗格宽度判断，不按视口；放不下时整列收起，不再让面板把窗格撑出横向滚动。
 * 从卡片切回列需要多出一段余量，见 ANNOTATION_LAYOUT_SWITCH_BACK_HYSTERESIS。
 */
export function resolveAnnotationLayoutMode(input: ResolveAnnotationLayoutModeInput): AnnotationLayoutMode {
  const requiredWidth = input.contentRight
    + ANNOTATION_HANDLE_RIGHT_OFFSET
    + ANNOTATION_PANEL_GAP
    + input.columnWidth
    + ANNOTATION_COLUMN_TRAILING_MARGIN
  const switchBackMargin = input.previousMode === 'popover' ? ANNOTATION_LAYOUT_SWITCH_BACK_HYSTERESIS : 0
  return input.paneWidth >= requiredWidth + switchBackMargin ? 'column' : 'popover'
}

export interface AnnotationHandleSummaryInput {
  readonly state?: string | null
}

/**
 * 段落右侧批注图标显示什么：没有批注时是“添加”，有未解决的是普通批注图标，全部解决后是对勾。
 *
 * 中文说明：正在新建、还没确认的草稿不算一条批注，图标保持草稿出现前的样子。
 */
export function summarizeAnnotationHandle(
  annotations: readonly AnnotationHandleSummaryInput[]
): AnnotationHandleSummaryView {
  const written = annotations.filter(annotation => annotation.state !== 'creating')
  if (written.length === 0) return { status: 'none', count: 0 }
  const allResolved = written.every(annotation => annotation.state === 'resolved')
  return { status: allResolved ? 'resolved' : 'active', count: written.length }
}

export type AnnotationHandleLabelKey =
  | 'editor.annotation.handle.add'
  | 'editor.annotation.handle.one'
  | 'editor.annotation.handle.many'

/** 图标按钮的可读名称：没有批注时是“添加批注”，有批注时报条数。 */
export function resolveAnnotationHandleLabelKey(summary: AnnotationHandleSummaryView): AnnotationHandleLabelKey {
  if (summary.count === 0) return 'editor.annotation.handle.add'
  return summary.count === 1 ? 'editor.annotation.handle.one' : 'editor.annotation.handle.many'
}

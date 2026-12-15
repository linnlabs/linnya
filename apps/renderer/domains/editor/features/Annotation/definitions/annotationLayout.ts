/**
 * 批注在文档窗格里的两种摆法。
 *
 * - column：窗格放得下时，批注排成正文右侧的一列（原有布局）；
 * - popover：窗格放不下时收起整列，有批注的段落右侧常驻图标，点开是一张卡片。
 */
export type AnnotationLayoutMode = 'column' | 'popover'

/** 批注按钮右缘到根块右边界的距离（按钮用 `right: -32px` 挂在根块外侧）。 */
export const ANNOTATION_HANDLE_RIGHT_OFFSET = 32

/** 批注列与按钮之间的间距。 */
export const ANNOTATION_PANEL_GAP = 6

/** 批注列右侧至少留给窗格边缘的空白，避免面板贴着滚动条。 */
export const ANNOTATION_COLUMN_TRAILING_MARGIN = 16

/**
 * 从卡片切回列时多要求的宽度。
 *
 * 中文说明：拖动右栏分隔线停在切换点附近时，宽度会在一两像素内来回变；
 * 只在“明显放得下”时才切回列，避免批注在列和卡片之间来回闪。
 */
export const ANNOTATION_LAYOUT_SWITCH_BACK_HYSTERESIS = 24

/** 弹出卡片的宽度。 */
export const ANNOTATION_POPOVER_WIDTH = 280

/** 卡片与图标之间的距离：卡片贴着图标下沿弹出。 */
export const ANNOTATION_POPOVER_GAP = 4

/** 批注入口图标的三种状态：没有批注、有未解决的、全部已解决。 */
export type AnnotationHandleStatus = 'none' | 'active' | 'resolved'

export interface AnnotationHandleSummaryView {
  readonly status: AnnotationHandleStatus
  /** 已成文的批注条数；正在新建、还没确认的草稿不算。 */
  readonly count: number
}

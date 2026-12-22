/**
 * 评论在正文旁怎么摆。用户选显示方式，窗格宽度和右侧列表再决定实际摆法。
 */
export interface CommentSurface {
  /** 正文右侧排一列卡片。 */
  readonly column: boolean
  /** 有评论的段落右侧常驻图标。 */
  readonly icons: boolean
  /** 点图标、点标记时弹出这一段的卡片；列表打开时由列表显示，不弹。 */
  readonly popover: boolean
  /** 正文标记画全部，还是只画正在看的那一条。 */
  readonly marks: 'all' | 'active'
}

/** 段落右侧图标的右缘到根块右边界的距离（图标用 `right: -32px` 挂在根块外侧）。 */
export const COMMENT_HANDLE_RIGHT_OFFSET = 32

/** 卡片列与图标之间的间距。 */
export const COMMENT_COLUMN_GAP = 6

/** 卡片列右侧至少留给窗格边缘的空白，避免贴着滚动条。 */
export const COMMENT_COLUMN_TRAILING_MARGIN = 16

/**
 * 从图标切回列时多要求的宽度。
 * 拖动右栏分隔线停在切换点附近时，宽度会在一两像素内来回变；明显放得下才切回列，避免来回闪。
 */
export const COMMENT_COLUMN_SWITCH_BACK_HYSTERESIS = 24

/** 上下两组卡片之间的距离。 */
export const COMMENT_GROUP_GAP = 8

/** 卡片比段落高出这么多，第一行评论才与正文第一行齐平：卡片有内边距，段落没有。 */
export const COMMENT_GROUP_LIFT = 4

/** 弹出卡片与图标之间的距离。 */
export const COMMENT_POPOVER_GAP = 4

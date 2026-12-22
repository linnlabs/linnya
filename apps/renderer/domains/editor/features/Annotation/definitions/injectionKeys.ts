import type { DocumentCommentQuote } from '@app/schemas'
import type { ComputedRef, InjectionKey, Ref } from 'vue'
import type { AnnotationRuntimeAnnotation, AnnotationRuntimeStoreLike } from '../readModel'
import type { AnnotationLayoutMode } from './annotationLayout'

/** 在这一段再写一条批注；带 `quote` 时只批注其中几个字。 */
export type AnnotationCreateTrigger = (
  target: { readonly blockId: string; readonly quote?: DocumentCommentQuote }
) => Promise<string | null> | string | null
export type AnnotationListByBlockId = (blockId: string) => readonly AnnotationRuntimeAnnotation[]

/**
 * 批注面板定位器的窄接口。
 *
 * 中文说明：Annotation UI 只声明自己实际会调用的能力，避免继续通过字符串 inject
 * 拿到一个不透明的大对象。布局管理器内部实现仍留在 Annotation position 模块。
 */
export interface AnnotationPanelPositionManagerLike {
  recalculateAllPositions?: (resetToIdeal?: boolean) => Promise<void> | void
  invalidateLayoutCacheForAnnotation?: (annotationId: string) => void
  handleOverlapsOnly?: () => Promise<void> | void
  getPanelMountElement?: () => HTMLElement | null
  getLayoutViewportElement?: () => HTMLElement | null
}

export const ANNOTATION_RUNTIME_STORE_KEY: InjectionKey<
  Ref<AnnotationRuntimeStoreLike | null | undefined>
> = Symbol('ANNOTATION_RUNTIME_STORE_KEY')

export const ANNOTATION_PANEL_POSITION_MANAGER_KEY: InjectionKey<
  Ref<AnnotationPanelPositionManagerLike | null | undefined>
> = Symbol('ANNOTATION_PANEL_POSITION_MANAGER_KEY')

export const ANNOTATIONS_BY_BLOCK_ID_KEY: InjectionKey<ComputedRef<AnnotationListByBlockId>> =
  Symbol('ANNOTATIONS_BY_BLOCK_ID_KEY')

export const TRIGGER_ANNOTATION_CREATE_KEY: InjectionKey<AnnotationCreateTrigger> = Symbol(
  'TRIGGER_ANNOTATION_CREATE_KEY'
)

/**
 * 关闭卡片的原因。
 *
 * 中文说明：点外面、再点图标、Esc、图标滚出可见范围，都等同于“离开这条批注”，
 * 按列模式点外面的规则收尾（保存编辑、有内容的新建确认、空的新建取消）；
 * 切回列（layout）时草稿原样搬到列里，删空（empty）和换文档（document）没有草稿可收。
 */
export type AnnotationPopoverCloseReason =
  | 'outside'
  | 'toggle'
  | 'escape'
  | 'scroll-out'
  | 'layout'
  | 'empty'
  | 'document'

/** 正在看的批注：正文标记和批注卡片据此互相加深。 */
export interface AnnotationEmphasis {
  /** 点了标记打开的那一处，同一处可以有多条，最里层的在前。 */
  readonly activeIds: Readonly<Ref<readonly string[]>>
  /** 点开的加上鼠标停着的，卡片按它突出对应的那几条。 */
  readonly focusedIds: ComputedRef<ReadonlySet<string>>
  setHovered: (annotationId: string, isHovered: boolean) => void
}

/**
 * 当前 Editor 的批注摆法与弹出卡片状态。
 *
 * 中文说明：列模式和卡片模式共用同一份批注 store 与命令；这里只多出两样临时态：
 * 当前用哪种摆法、卡片开在哪一段。
 */
export interface AnnotationPresentation {
  readonly mode: Readonly<Ref<AnnotationLayoutMode>>
  readonly columnWidth: Readonly<Ref<number>>
  readonly openBlockId: Readonly<Ref<string | null>>
  /** 卡片对齐的图标元素；图标还没挂上（例如刚滚到位）时为 null。 */
  readonly openAnchor: ComputedRef<HTMLElement | null>
  /** 图标挂载时登记自己，卸载时调用返回值注销。 */
  registerHandle: (blockId: string, element: HTMLElement) => () => void
  readonly emphasis: AnnotationEmphasis
  /** 按下已有批注段落右侧的图标：卡片模式下开关该段卡片。列模式下图标直接再写一条，不走这里。 */
  toggleBlock: (blockId: string) => void
  /** 其他入口（快捷键、定位）要让用户看到某段的批注：卡片模式下打开该段卡片。 */
  revealBlock: (blockId: string) => void
  closePopover: (reason: AnnotationPopoverCloseReason) => void
  /** 卡片所在的面板登记“收尾进行中的批注”的做法；卡片关闭时按原因调用。 */
  bindPendingCommit: (commit: () => void) => () => void
}

export const ANNOTATION_PRESENTATION_KEY: InjectionKey<AnnotationPresentation> = Symbol(
  'ANNOTATION_PRESENTATION_KEY'
)

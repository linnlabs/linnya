import type { DocumentCommentQuote } from '@app/schemas'

/** 选中的几个字现在在文档里的位置。 */
export interface AnnotationRange {
  readonly from: number
  readonly to: number
}

/**
 * 一条带原文的批注在编辑器里的运行态。文档里只存 `quote`，这里记它现在对应哪几个字。
 * 批注整段的（没有 `quote`）不在这里。
 */
export interface AnnotationAnchor {
  readonly id: string
  /** 批注所在的根块；`range` 可以跨到后面几段，但开头总在这一段。 */
  readonly blockId: string
  /** 文档里存着的原文，可能比 `range` 旧，保存时更新。 */
  readonly quote: DocumentCommentQuote
  /** 找不到原文时为 null，界面退回整段并写明“原文已改动”。 */
  readonly range: AnnotationRange | null
  /** 只找回了开头那一截时为 false，这时不能拿现在的范围去覆盖存着的原文。 */
  readonly intact: boolean
  readonly kind: 'annotation' | 'draft'
  readonly resolved: boolean
  /** 批注现在还在不在文档里。随段落或批注一起删掉后仍记着位置，撤销时直接接回。 */
  readonly attached: boolean
  /** 每次被删短、删掉之前的样子，旧的在前；只供撤销时接回。 */
  readonly earlier: readonly DocumentCommentQuote[]
}

export type AnnotationAnchors = ReadonlyMap<string, AnnotationAnchor>

/** 正在写、还没进文档的批注；它的位置同样要随正文移动。 */
export interface AnnotationDraftAnchor {
  readonly id: string
  readonly blockId: string
  readonly quote: DocumentCommentQuote
}

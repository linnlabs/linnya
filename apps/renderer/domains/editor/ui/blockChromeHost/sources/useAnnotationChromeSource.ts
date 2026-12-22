import { computed, inject, type ComputedRef } from 'vue'
import { EDITOR_COMMENTS_KEY } from '../../../features/Annotation/definitions/editorComments'

const NO_BLOCK_IDS: ReadonlySet<string> = new Set()

/** 正在写评论、弹出卡片开着的段落：图标要挂着，卡片才有地方对齐。 */
export function useAnnotationChromeSource(): ComputedRef<string[]> {
  const comments = inject(EDITOR_COMMENTS_KEY, null)
  return computed(() => [comments?.draft.value?.blockId, comments?.popoverBlockId.value]
    .filter(blockId => typeof blockId === 'string'))
}

/**
 * 评论收成图标时，需要常驻图标的段落。
 * 只多挂右侧图标，不挂左侧手柄等其他操作；Host 再与已水合的块取交集，滚动时只为视口附近的块挂。
 */
export function useAnnotationPinnedHandleSource(): ComputedRef<ReadonlySet<string>> {
  const comments = inject(EDITOR_COMMENTS_KEY, null)
  return computed(() => (
    comments?.surface.value.icons ? new Set(comments.threadsByBlock.value.keys()) : NO_BLOCK_IDS
  ))
}

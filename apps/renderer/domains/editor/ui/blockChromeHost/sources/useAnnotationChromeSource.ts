import { computed, inject, ref, type Ref, type ComputedRef } from 'vue'
import {
  ANNOTATION_PRESENTATION_KEY,
  ANNOTATION_RUNTIME_STORE_KEY,
} from '../../../features/Annotation/definitions/injectionKeys'
import {
  useAnnotatedRootBlockIds,
  useAnnotationActiveRootBlockIds,
  type AnnotationRuntimeStoreLike,
} from '../../../features/Annotation/readModel'

const NO_PINNED_BLOCK_IDS: ReadonlySet<string> = new Set()

/**
 * 批注交互对应的 active chrome 来源。
 *
 * 中文说明：这里只读取 Annotation feature 暴露的窄运行态，不直接依赖面板 DOM。
 */
export function useAnnotationChromeSource(): ComputedRef<string[]> {
  const annotationStore = inject<Ref<AnnotationRuntimeStoreLike | null | undefined>>(
    ANNOTATION_RUNTIME_STORE_KEY,
    ref(null)
  )

  return useAnnotationActiveRootBlockIds(annotationStore)
}

/**
 * 卡片模式下需要常驻批注图标的块。
 *
 * 中文说明：这不是 active chrome 来源——只多挂右侧批注图标，不挂左侧手柄等其他 chrome；
 * Host 再与已水合的块取交集，滚动时只为视口附近的块挂图标。
 */
export function useAnnotationPinnedHandleSource(): ComputedRef<ReadonlySet<string>> {
  const annotationStore = inject<Ref<AnnotationRuntimeStoreLike | null | undefined>>(
    ANNOTATION_RUNTIME_STORE_KEY,
    ref(null)
  )
  const presentation = inject(ANNOTATION_PRESENTATION_KEY, null)
  const annotatedBlockIds = useAnnotatedRootBlockIds(annotationStore)

  return computed(() => {
    return presentation?.mode.value === 'popover' ? annotatedBlockIds.value : NO_PINNED_BLOCK_IDS
  })
}

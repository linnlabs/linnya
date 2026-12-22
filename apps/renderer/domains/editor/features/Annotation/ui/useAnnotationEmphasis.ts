/**
 * 正在看哪几条批注：点了标记、鼠标停在标记或卡片上、卡片打开着、正在写。
 *
 * 正文标记和批注卡片读同一份，才能互相加深。标记画在编辑器里，这里把要加深的编号交给它，
 * 它再把点击和悬停交回来。
 */

import { useTimer } from '@linnya/renderer-ui'
import { computed, nextTick, shallowRef, watch, type Ref } from 'vue'
import type { Editor } from '@tiptap/vue-3'
import type { AnnotationEmphasis } from '../definitions/injectionKeys'
import { emphasizeAnnotationMarks } from '../extensions/annotationMarkPlugin'
import type { AnnotationRuntimeStoreLike } from '../readModel'
import { readPendingAnnotationIds } from '../readModel'

export interface UseAnnotationEmphasisOptions {
  readonly editor: Readonly<Ref<Editor | null>>
  readonly annotationStore: Readonly<Ref<AnnotationRuntimeStoreLike | null | undefined>>
  readonly openBlockId: Readonly<Ref<string | null>>
  /** 点了标记：卡片模式下打开它所在段落的卡片。 */
  readonly onOpen: (annotationIds: readonly string[]) => void
}

export function useAnnotationEmphasis(options: UseAnnotationEmphasisOptions): AnnotationEmphasis {
  const active = shallowRef<readonly string[]>([])
  const hovered = shallowRef<readonly string[]>([])
  const openTimer = useTimer()
  const focusedIds = computed<ReadonlySet<string>>(() => new Set([...active.value, ...hovered.value]))

  const emphasizedIds = computed<ReadonlySet<string>>(() => {
    const store = options.annotationStore.value
    // 正在写的时候只加深正在写的那几个字，看得出这条说的是哪里。
    const pendingIds = readPendingAnnotationIds(store)
    if (pendingIds.length > 0) return new Set([...pendingIds, ...hovered.value])
    const ids = new Set(focusedIds.value)
    const openBlockId = options.openBlockId.value
    // 从图标打开卡片时没有点具体哪一条，这一段的都加深，看得出各自说的是哪里。
    if (openBlockId && active.value.length === 0) {
      for (const { id } of store?.getAnnotationsByBlockId?.(openBlockId) ?? []) if (id) ids.add(id)
    }
    return ids
  })

  watch([() => options.editor.value, emphasizedIds], async () => {
    // 编辑器更新画面时会顺带挂载 Vue 组件，Vue 就在那时把排队的 watch 一起跑掉：
    // 在这里直接派发，会嵌在编辑器自己的更新中间，外层随后又把标记画回旧样子。等这一轮走完再派发。
    await nextTick()
    const editor = options.editor.value
    if (!editor || editor.isDestroyed) return
    const transaction = emphasizeAnnotationMarks(editor.state, emphasizedIds.value)
    if (transaction) editor.view.dispatch(transaction)
  })

  watch(() => options.editor.value, (editor, _previous, onCleanup) => {
    active.value = []
    hovered.value = []
    if (!editor) return
    const open = ({ annotationIds }: { annotationIds: readonly string[] }) => {
      // 卡片正开着时，这次点击稍后还会冒泡到 document，被当成“点了外面”关掉卡片；等它走完再打开新的一处。
      openTimer.start(() => {
        active.value = annotationIds
        if (annotationIds.length > 0) options.onOpen(annotationIds)
      }, 0)
    }
    const hover = ({ annotationIds }: { annotationIds: readonly string[] }) => { hovered.value = annotationIds }
    editor.on('annotationMarkOpen', open)
    editor.on('annotationMarkHover', hover)
    onCleanup(() => {
      openTimer.cancel()
      editor.off('annotationMarkOpen', open)
      editor.off('annotationMarkHover', hover)
    })
  }, { immediate: true })

  watch(options.openBlockId, openBlockId => { if (!openBlockId) active.value = [] })

  return {
    activeIds: active,
    focusedIds,
    setHovered: (annotationId, isHovered) => {
      if (isHovered) hovered.value = [annotationId]
      else if (hovered.value.includes(annotationId)) hovered.value = []
    },
  }
}

/**
 * 正文标记和评论卡片互相加深：正在看的、鼠标停着的、正在写的。
 *
 * 标记画在编辑器里，这里把要加深的编号交给它，它再把点击和悬停交回来。没有标记可加深的
 * （评论整段的、原文已改动的）改为突出整段。
 */

import { useTimer } from '@linnya/renderer-ui'
import { computed, nextTick, shallowRef, watch, type ComputedRef, type Ref, type WritableComputedRef } from 'vue'
import type { Editor } from '@tiptap/vue-3'
import type { DocumentCommentThread } from '@app/schemas'
import type { CommentSurface } from '../definitions/commentSurface'
import type { CommentDraft } from '../definitions/editorComments'
import { emphasizeAnnotationMarks } from '../extensions/annotationMarkPlugin'
import { findRootBlockElement } from './editorCommentDom'

const HIGHLIGHTED_BLOCK_CLASS = 'annotation-highlight-block'

export interface UseCommentEmphasisOptions {
  readonly editor: Readonly<Ref<Editor | null>>
  readonly surface: ComputedRef<CommentSurface>
  readonly draft: ComputedRef<CommentDraft | null>
  readonly threads: ComputedRef<readonly DocumentCommentThread[]>
  readonly activeThread: ComputedRef<DocumentCommentThread | null>
  readonly activeThreadId: WritableComputedRef<string | null>
  /** 弹出卡片里的几条。 */
  readonly popoverThreads: ComputedRef<readonly DocumentCommentThread[]>
}

export function useCommentEmphasis(options: UseCommentEmphasisOptions) {
  const { editor, surface, draft, activeThread, activeThreadId } = options
  const hovered = shallowRef<readonly string[]>([])
  const openTimer = useTimer()
  const hoveredThreadIds = computed<ReadonlySet<string>>(() => new Set(hovered.value))

  const emphasizedIds = computed<ReadonlySet<string>>(() => {
    const ids = new Set(hovered.value)
    if (draft.value) return ids.add(draft.value.id)
    if (activeThreadId.value) return ids.add(activeThreadId.value)
    // 从图标打开、还没点具体哪一条：这一段的都加深，看得出各自说的是哪里。
    for (const thread of options.popoverThreads.value) ids.add(thread.id)
    return ids
  })

  watch([editor, emphasizedIds], async () => {
    // 编辑器更新画面时会顺带挂载 Vue 组件，Vue 就在那时把排队的 watch 一起跑掉：
    // 在这里直接派发，会嵌在编辑器自己的更新中间，外层随后又把标记画回旧样子。等这一轮走完再派发。
    await nextTick()
    const current = editor.value
    if (!current || current.isDestroyed) return
    const transaction = emphasizeAnnotationMarks(current.state, emphasizedIds.value)
    if (transaction) current.view.dispatch(transaction)
  })

  const highlightedBlockId = computed(() => {
    const thread = options.threads.value.find(({ id }) => hoveredThreadIds.value.has(id)) ?? activeThread.value
    if (draft.value && hovered.value.length === 0) return draft.value.quote ? null : draft.value.blockId
    return thread && (!thread.target.quote || thread.anchor !== 'current') ? thread.target.part : null
  })
  watch(highlightedBlockId, (blockId, _previous, onCleanup) => {
    const element = blockId && editor.value && !editor.value.isDestroyed ? findRootBlockElement(editor.value, blockId) : null
    element?.classList.add(HIGHLIGHTED_BLOCK_CLASS)
    onCleanup(() => element?.classList.remove(HIGHLIGHTED_BLOCK_CLASS))
  })

  watch(editor, (current, _previous, onCleanup) => {
    hovered.value = []
    if (!current) return
    const open = ({ annotationIds: [threadId] }: { annotationIds: readonly string[] }) => {
      // 隐藏时看不见的标记不接受点击；正在写的那条自己也有标记，点它不是打开别的评论。
      if (!threadId || surface.value.marks === 'active' || threadId === draft.value?.id) return
      // 弹出卡片正开着时，这次点击稍后还会冒泡到 document，被当成“点了外面”关掉卡片；等它走完再打开新的一处。
      openTimer.start(() => { activeThreadId.value = threadId }, 0)
    }
    const hover = ({ annotationIds }: { annotationIds: readonly string[] }) => {
      hovered.value = surface.value.marks === 'all' ? annotationIds : []
    }
    current.on('annotationMarkOpen', open)
    current.on('annotationMarkHover', hover)
    onCleanup(() => {
      openTimer.cancel()
      current.off('annotationMarkOpen', open)
      current.off('annotationMarkHover', hover)
    })
  }, { immediate: true })

  return {
    hoveredThreadIds,
    setHoveredThread: (threadId: string | null) => { hovered.value = threadId ? [threadId] : [] },
  }
}

/**
 * 批注摆法（列 / 卡片）与弹出卡片的状态和入口。
 *
 * 中文说明：
 * - 摆法按当前 Editor 所在文档窗格的宽度判断（不按视口），窗格变化由 ResizeObserver 按帧合并；
 * - 卡片只是批注的另一种摆法：内容、草稿、命令都还是同一个 store，切换摆法不丢正在写的内容；
 * - 所有打开批注的入口（段落图标、段落菜单、快捷键、定位）在卡片模式下都落到同一张卡片。
 */

import { computed, onScopeDispose, shallowReactive, shallowRef, watch, type Ref } from 'vue'
import { useFrameBatch } from '@linnya/renderer-ui'
import type { Editor } from '@tiptap/vue-3'
import { ROOT_BLOCK_DOM_CLASSES } from '../../../shared/rootBlockDomContract'
import type { AnnotationLayoutMode } from '../definitions/annotationLayout'
import type {
  AnnotationPanelPositionManagerLike,
  AnnotationPopoverCloseReason,
  AnnotationPresentation,
} from '../definitions/injectionKeys'
import { resolveAnnotationColumnWidth, resolveAnnotationLayoutMode } from '../functions/resolveAnnotationLayout'
import { readAnnotationAnchors } from '../extensions/AnnotationAnchorExtension'
import { useAnnotationEmphasis } from './useAnnotationEmphasis'
import { useAnnotationActiveRootBlockIds, useAnnotationPanelPresence, type AnnotationRuntimeStoreLike } from '../readModel'

export interface UseAnnotationPresentationOptions {
  readonly editor: Readonly<Ref<Editor | null>>
  readonly annotationStore: Readonly<Ref<AnnotationRuntimeStoreLike | null | undefined>>
  readonly layoutManager: Readonly<Ref<AnnotationPanelPositionManagerLike | null | undefined>>
}

/** 这些原因等同于“离开这条批注”，按列模式点外面的规则收尾。 */
const COMMITTING_CLOSE_REASONS: ReadonlySet<AnnotationPopoverCloseReason> = new Set([
  'outside',
  'toggle',
  'escape',
  'scroll-out',
])

export function useAnnotationPresentation(options: UseAnnotationPresentationOptions): AnnotationPresentation {
  const mode = shallowRef<AnnotationLayoutMode>('column')
  const columnWidth = shallowRef(resolveAnnotationColumnWidth(Number.POSITIVE_INFINITY))
  const openBlockId = shallowRef<string | null>(null)
  const handles = shallowReactive(new Map<string, HTMLElement>())
  let pendingCommit: (() => void) | null = null

  const openAnchor = computed(() => (openBlockId.value ? handles.get(openBlockId.value) ?? null : null))
  const pendingBlockIds = useAnnotationActiveRootBlockIds(options.annotationStore)

  function readBlockAnnotationCount(blockId: string): number {
    return options.annotationStore.value?.getAnnotationsByBlockId?.(blockId).length ?? 0
  }

  // ---- 摆法：量窗格宽度与正文右边界 ----

  function measure(): void {
    const shell = options.layoutManager.value?.getLayoutViewportElement?.()
    const firstRootBlock = options.editor.value?.view.dom.querySelector(`.${ROOT_BLOCK_DOM_CLASSES.body}`)
    if (!shell || !firstRootBlock) return
    const shellRect = shell.getBoundingClientRect()
    // 列模式下面板曾把窗格撑出横向滚动，换算到窗格内容坐标时要把已滚动的距离加回来。
    const contentRight = firstRootBlock.getBoundingClientRect().right - shellRect.left - shell.clientLeft + shell.scrollLeft
    const paneWidth = shell.clientWidth
    const nextColumnWidth = resolveAnnotationColumnWidth(paneWidth)
    columnWidth.value = nextColumnWidth
    mode.value = resolveAnnotationLayoutMode({
      paneWidth,
      contentRight,
      columnWidth: nextColumnWidth,
      previousMode: mode.value,
    })
  }

  // 首批已保存的批注可能早于 ResizeObserver 到达。窄窗直接用卡片，避免先排一整列再拆掉。
  // 新建草稿沿用交互开始时的摆法，避免在确认过程中把它重新打开。
  const presence = useAnnotationPanelPresence(options.annotationStore)
  watch(() => presence.value.hasPanels, (hasPanels) => {
    if (hasPanels && !pendingBlockIds.value.length) measure()
  })

  const measureFrame = useFrameBatch(measure)

  // 窗格宽度会因右栏、侧栏收放和拖拽而变；只看宽度变化，打字撑高正文不触发重量。
  const lastWidths = new WeakMap<Element, number>()
  const resizeObserver = new ResizeObserver((entries) => {
    const widthChanged = entries.some((entry) => {
      const previousWidth = lastWidths.get(entry.target)
      lastWidths.set(entry.target, entry.contentRect.width)
      return previousWidth !== entry.contentRect.width
    })
    if (widthChanged) measureFrame.request()
  })
  // Editor 先于外层 Document Surface 挂进文档；等下一帧再解析当前 Editor 所属的窗格。
  // 窗格必须用布局管理器认定的 owner，不自己 closest 猜，否则嵌套 shell 会串台。
  const observeFrame = useFrameBatch(() => {
    resizeObserver.disconnect()
    const editorRoot = options.editor.value?.view.dom
    const shell = options.layoutManager.value?.getLayoutViewportElement?.()
    if (!editorRoot || !shell) return
    resizeObserver.observe(shell)
    resizeObserver.observe(editorRoot)
  })
  watch(
    () => [options.editor.value, options.layoutManager.value] as const,
    ([editor, layoutManager]) => {
      resizeObserver.disconnect()
      if (editor && layoutManager) observeFrame.request()
    },
    { immediate: true }
  )

  // ---- 卡片开关 ----

  function openPopover(blockId: string): void {
    if (mode.value !== 'popover') return
    openBlockId.value = blockId
  }

  function closePopover(reason: AnnotationPopoverCloseReason): void {
    if (!openBlockId.value) return
    if (COMMITTING_CLOSE_REASONS.has(reason)) pendingCommit?.()
    openBlockId.value = null
  }

  function toggleBlock(blockId: string): void {
    if (mode.value === 'column') return
    if (openBlockId.value === blockId) {
      closePopover('toggle')
      return
    }
    revealBlock(blockId)
  }

  function revealBlock(blockId: string): void {
    if (readBlockAnnotationCount(blockId) === 0) return
    // 从一段的卡片直接换到另一段：先按“离开”收尾上一段正在写的内容。
    if (openBlockId.value && openBlockId.value !== blockId) closePopover('outside')
    openPopover(blockId)
  }

  const emphasis = useAnnotationEmphasis({
    editor: options.editor,
    annotationStore: options.annotationStore,
    openBlockId,
    onOpen: ([annotationId]) => {
      // 几条重叠时按最里层那条所在的段落打开；跨段批注的卡片在它开头那一段。
      const editor = options.editor.value
      const blockId = editor && readAnnotationAnchors(editor.state).get(annotationId)?.blockId
      if (blockId) revealBlock(blockId)
    },
  })

  function registerHandle(blockId: string, element: HTMLElement): () => void {
    handles.set(blockId, element)
    return () => {
      // 同一段的图标换挂载点时，新图标可能先登记；只注销自己。
      if (handles.get(blockId) === element) handles.delete(blockId)
    }
  }

  function bindPendingCommit(commit: () => void): () => void {
    pendingCommit = commit
    return () => {
      if (pendingCommit === commit) pendingCommit = null
    }
  }

  // 切回列：卡片关掉，草稿原样回到列里。切到卡片：正在写的那段直接打开卡片，接着写。
  watch(mode, (nextMode) => {
    if (nextMode === 'column') {
      closePopover('layout')
      return
    }
    const pendingBlockId = pendingBlockIds.value[0]
    if (pendingBlockId) openPopover(pendingBlockId)
  })

  // 最后一条被删掉（或文档换了、该段不在了）时没有可显示的内容，卡片跟着关。
  watch(
    () => (openBlockId.value ? readBlockAnnotationCount(openBlockId.value) : null),
    (count) => {
      if (count === 0) closePopover('empty')
    }
  )

  watch(
    () => options.editor.value,
    () => closePopover('document')
  )

  onScopeDispose(() => {
    resizeObserver.disconnect()
    openBlockId.value = null
    pendingCommit = null
  })

  return {
    mode,
    columnWidth,
    openBlockId,
    openAnchor,
    emphasis,
    registerHandle,
    toggleBlock,
    revealBlock,
    closePopover,
    bindPendingCommit,
  }
}

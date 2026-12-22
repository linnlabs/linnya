/**
 * 卡片列里每组放在哪、现在要挂哪几组。
 *
 * 卡片与正文在同一个滚动容器里，滚动时位置不变，只换挂着的几组。段落位置只在正文尺寸或评论所在的段落
 * 变了以后重量：同一行里打字不改变任何段落的位置，不该为它量一遍所有卡片。
 */

import { computed, nextTick, onMounted, onScopeDispose, shallowReactive, shallowRef, watch } from 'vue'
import type { Editor } from '@tiptap/vue-3'
import { useFrameBatch } from '@linnya/renderer-ui'
import { ROOT_BLOCK_DOM_CLASSES } from '../../../shared/rootBlockDomContract'
import { resolveEditorScrollRoot } from '../../../ui/runtime/resolveEditorScrollRoot'
import { COMMENT_COLUMN_GAP, COMMENT_GROUP_GAP, COMMENT_GROUP_LIFT, COMMENT_HANDLE_RIGHT_OFFSET } from '../definitions/commentSurface'
import type { EditorComments } from '../definitions/editorComments'
import { estimateCommentGroupHeight, type CommentCardMetrics } from '../functions/estimateCommentGroupHeight'
import { layoutCommentGroups } from '../functions/layoutCommentGroups'
import { readCommentCardMetrics } from './commentCardMetrics'
import { findRootBlockElement } from './editorCommentDom'

/** 视野上下多挂这么高的一段，滚动时卡片先挂好再进视野。 */
const OVERSCAN = 600

interface MeasuredHeight {
  /** 量的时候是什么内容、什么状态；对不上就不能再用。 */
  readonly key: unknown
  readonly expanded: boolean
  readonly hasAgentRun: boolean
  readonly height: number
}

export interface CommentColumnGroup {
  readonly blockId: string
  readonly top: number
}

export function useCommentColumnLayout(options: {
  readonly editor: Editor
  readonly layer: HTMLElement
  readonly comments: EditorComments
  /** 用户点开了“还有 N 条”的段落。 */
  readonly expandedBlockIds: ReadonlySet<string>
}) {
  const { editor, layer, comments, expandedBlockIds } = options
  const shell = resolveEditorScrollRoot(editor)
  const left = shallowRef(0)
  /** 有评论的段落，按正文先后。 */
  const blockTops = shallowRef<ReadonlyMap<string, number>>(new Map())
  const measuredHeights = shallowReactive(new Map<string, MeasuredHeight>())
  const metrics = shallowRef<CommentCardMetrics | null>(null)
  const viewport = shallowRef({ top: 0, bottom: 0 })
  /** 打开、收起、增减评论引起的让位有过渡；正文改动带来的移动要与正文同时到位，不能拖在后面。 */
  const isYielding = shallowRef(false)

  // 写评论时每打一个字草稿都是新的一份，只取它在哪一段：段落没变就不用重量所有卡片的位置。
  const draftBlockId = computed(() => comments.draft.value?.blockId ?? null)
  const columnBlockIds = computed<ReadonlySet<string>>(() => {
    const ids = new Set(comments.threadsByBlock.value.keys())
    if (draftBlockId.value) ids.add(draftBlockId.value)
    return ids
  })

  function measureBlocks(): void {
    if (editor.isDestroyed) return
    const layerRect = layer.getBoundingClientRect()
    const tops: [string, number][] = []
    for (const blockId of columnBlockIds.value) {
      const block = findRootBlockElement(editor, blockId)
      if (!block) continue
      // 长文档里离屏的段落只剩占位外壳，没有正文元素；从外壳加上内边距算，挂上前后是同一个位置。
      const top = block.getBoundingClientRect().top + Number.parseFloat(getComputedStyle(block).paddingTop)
      tops.push([blockId, Math.round(top - layerRect.top) - COMMENT_GROUP_LIFT])
    }
    const body = editor.view.dom.querySelector(`.${ROOT_BLOCK_DOM_CLASSES.body}`)
    if (body) {
      left.value = Math.round(body.getBoundingClientRect().right - layerRect.left)
        + COMMENT_HANDLE_RIGHT_OFFSET + COMMENT_COLUMN_GAP
    }
    // 正在写的那一段可能还没有别的评论，按位置插回正文的先后里。
    tops.sort((a, b) => a[1] - b[1])
    const before = blockTops.value
    const moved = tops.some(([blockId, top]) => before.has(blockId) && before.get(blockId) !== top)
    if (moved) isYielding.value = false
    if (moved || before.size !== tops.length || tops.some(([blockId]) => !before.has(blockId))) blockTops.value = new Map(tops)
  }

  /** 只有一条的卡片，处理状态会让它多一行；几条合成的单行列表高度不受影响。 */
  function hasAgentRun(blockId: string): boolean {
    const [thread, second] = comments.threadsByBlock.value.get(blockId) ?? []
    return !!thread && !second && !!comments.agentRuns.value?.has(thread.id)
  }

  function readHeight(blockId: string): number {
    const threads = comments.threadsByBlock.value.get(blockId) ?? []
    const measured = measuredHeights.get(blockId)
    // 打开着、正在写的一定挂着，量到的就是现在的高度。
    if (measured && (blockId === comments.heldBlockId.value
      || (measured.key === threads && measured.expanded === expandedBlockIds.has(blockId)
        && measured.hasAgentRun === hasAgentRun(blockId)))) return measured.height
    return metrics.value ? estimateCommentGroupHeight(threads, expandedBlockIds.has(blockId), metrics.value, hasAgentRun(blockId)) : 0
  }

  const positions = computed(() => layoutCommentGroups(
    [...blockTops.value].map(([blockId, top]) => ({ blockId, top, height: readHeight(blockId) })),
    comments.heldBlockId.value,
    COMMENT_GROUP_GAP,
  ))

  const groups = computed<readonly CommentColumnGroup[]>(() => {
    const { top: from, bottom: to } = viewport.value
    return [...positions.value].flatMap(([blockId, top]) => (
      // 正在看、正在写的滚出视野也不卸载，否则写了一半的字和光标都没了。
      blockId === comments.heldBlockId.value || (top < to && top + readHeight(blockId) > from) ? [{ blockId, top }] : []
    ))
  })

  function readViewport(force: boolean): void {
    if (!shell) return
    const { scrollTop, clientHeight } = shell
    const covered = viewport.value.top <= Math.max(0, scrollTop - OVERSCAN / 2)
      && viewport.value.bottom >= scrollTop + clientHeight + OVERSCAN / 2
    if (force || !covered) viewport.value = { top: Math.max(0, scrollTop - OVERSCAN), bottom: scrollTop + clientHeight + OVERSCAN }
  }

  const scrollFrame = useFrameBatch(() => readViewport(false))
  // 尺寸通知在排版之后、绘制之前到达，这时读位置不会多触发一次排版，卡片也与正文同一帧到位。
  const contentObserver = new ResizeObserver(() => {
    measureBlocks()
    readViewport(true)
  })
  // 长文档滚动时，段落在占位外壳和真实内容之间来回换，每段差零点几个像素。换上换下的一样多，正文总高不变，
  // 中间的段落却挪了几个像素，所以换过的段落也要看着。
  const blockObserver = new MutationObserver(records => {
    for (const { addedNodes, removedNodes } of records) {
      for (const node of removedNodes) if (node instanceof Element) contentObserver.unobserve(node)
      for (const node of addedNodes) if (node instanceof Element && node.isConnected) contentObserver.observe(node)
    }
  })

  const observed = new Map<Element, string>()
  const heightObserver = new ResizeObserver(entries => {
    for (const { target, borderBoxSize } of entries) {
      const blockId = observed.get(target)
      const [box] = borderBoxSize
      if (!blockId || !box || !target.isConnected) continue
      const next = {
        key: comments.threadsByBlock.value.get(blockId) ?? [],
        expanded: expandedBlockIds.has(blockId),
        hasAgentRun: hasAgentRun(blockId),
        height: Math.round(box.blockSize),
      }
      const known = measuredHeights.get(blockId)
      if (known?.height !== next.height || known.key !== next.key || known.expanded !== next.expanded
        || known.hasAgentRun !== next.hasAgentRun) measuredHeights.set(blockId, next)
    }
  })

  /** 模板的函数引用：挂上时是元素，卸载时是 null。 */
  function observeGroup(blockId: string, reference: unknown): void {
    const element = reference instanceof Element ? reference : null
    for (const [known, id] of observed) {
      if (id !== blockId || known === element) continue
      heightObserver.unobserve(known)
      observed.delete(known)
    }
    if (!element || observed.has(element)) return
    observed.set(element, blockId)
    heightObserver.observe(element)
  }

  watch(comments.columnWidth, width => { metrics.value = readCommentCardMetrics(layer, width) }, { immediate: true })
  watch([columnBlockIds, comments.threadsByBlock], async () => {
    // 评论随正文事务更新，此刻编辑器可能还没画完这次改动。
    await nextTick()
    measureBlocks()
  })
  watch([comments.heldBlockId, comments.activeThreadId, comments.threadsByBlock, () => expandedBlockIds.size], () => {
    isYielding.value = true
  })

  onMounted(() => {
    measureBlocks()
    readViewport(true)
    contentObserver.observe(editor.view.dom)
    blockObserver.observe(editor.view.dom, { childList: true })
    if (shell) contentObserver.observe(shell)
    shell?.addEventListener('scroll', scrollFrame.request, { passive: true })
  })
  onScopeDispose(() => {
    contentObserver.disconnect()
    blockObserver.disconnect()
    heightObserver.disconnect()
    shell?.removeEventListener('scroll', scrollFrame.request)
  })

  return { left, groups, isYielding, observeGroup }
}

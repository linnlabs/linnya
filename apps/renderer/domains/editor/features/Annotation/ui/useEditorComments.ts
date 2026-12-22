/**
 * 正文旁评论的显示状态：怎么摆、正在看哪条、正在写哪条、弹出卡片开在哪。
 *
 * 评论本身在 `orchestration/editorDocumentComments`，这里只有界面状态。列、弹出卡片、段落图标和正文标记
 * 都读这一份，右侧列表通过共用的 `activeThreadId` 与它一致。
 */

import { computed, inject, onScopeDispose, shallowReactive, shallowRef, watch, type Ref } from 'vue'
import type { Editor } from '@tiptap/vue-3'
import { containsWithControlledPopups, useFrameBatch } from '@linnya/renderer-ui'
import type { DocumentCommentThread } from '@app/schemas'
import {
  COMMENT_AGENT_DIRECTORY_KEY,
  handOverMentionedComment,
  readDocumentCommentAgentRuns,
  useCommentDraftStore,
  useCommentsViewStore,
} from '@/domains/comments'
import { ROOT_BLOCK_DOM_CLASSES } from '../../../shared/rootBlockDomContract'
import { resolveEditorScrollRoot } from '../../../ui/runtime/resolveEditorScrollRoot'
import { positionCursorAtBlockEndWithHandshake } from '../../RenderVirtualization'
import type { EditorComments } from '../definitions/editorComments'
import { readAnnotationAnchors } from '../extensions/AnnotationAnchorExtension'
import { groupCommentThreads } from '../functions/groupCommentThreads'
import { doesCommentColumnFit, resolveCommentColumnWidth, resolveCommentSurface } from '../functions/resolveCommentSurface'
import type { AnnotationTarget } from '../functions/resolveAnnotationTarget'
import { readOpenedComments } from '../orchestration/editorDocumentComments'
import { findCommentLayer } from './editorCommentDom'
import { useCommentEmphasis } from './useCommentEmphasis'

const COMPOSER_SELECTOR = '[data-comment-draft]'
/** 点在这些地方不算“离开正在看的评论”：卡片自己、标记和图标各有自己的点击。 */
const COMMENT_SURFACE_SELECTOR = '.editor-comment-column, .annotation-mark, .annotation-handle'

export function useEditorComments(editor: Readonly<Ref<Editor | null>>): EditorComments {
  const view = useCommentsViewStore()
  const opened = computed(() => editor.value && readOpenedComments(editor.value))
  const controller = computed(() => opened.value?.controller ?? null)
  const agentDirectory = inject(COMMENT_AGENT_DIRECTORY_KEY, undefined)
  const agents = computed(() => agentDirectory?.value)
  const agentRuns = computed(() => controller.value ? readDocumentCommentAgentRuns(controller.value).states : undefined)
  const draft = computed(() => opened.value?.draft.value ?? null)
  const threadsByBlock = computed<EditorComments['threadsByBlock']['value']>(previous => (
    groupCommentThreads(controller.value?.threads.value ?? [], previous)
  ))
  const activeThreadId = computed({
    get: () => controller.value?.activeThreadId.value ?? null,
    set: threadId => { if (controller.value) controller.value.activeThreadId.value = threadId },
  })
  // 段落没了的只在右侧列表里看，正文旁没有它的位置；段落撤销回来就接着打开。
  const activeThread = computed<DocumentCommentThread | null>(() => (
    controller.value?.threads.value.find(thread => thread.id === activeThreadId.value && thread.anchor !== 'deleted') ?? null
  ))
  const heldBlockId = computed(() => draft.value?.blockId ?? activeThread.value?.target.part ?? null)

  // ---- 怎么摆：量窗格宽度与正文右边界 ----

  const columnFits = shallowRef(true)
  const columnWidth = shallowRef(resolveCommentColumnWidth(Number.POSITIVE_INFINITY))
  const surface = computed(() => resolveCommentSurface({
    display: view.display, listOpen: view.listOpen, columnFits: columnFits.value,
  }))

  function measure(): void {
    const shell = resolveEditorScrollRoot(editor.value)
    const firstBlock = editor.value?.view.dom.querySelector(`.${ROOT_BLOCK_DOM_CLASSES.body}`)
    if (!shell || !firstBlock) return
    // 窗格可能已经横向滚动过，换算到内容坐标要把滚动的距离加回来。
    const contentRight = firstBlock.getBoundingClientRect().right - shell.getBoundingClientRect().left
      - shell.clientLeft + shell.scrollLeft
    const paneWidth = shell.clientWidth
    columnWidth.value = resolveCommentColumnWidth(paneWidth)
    columnFits.value = doesCommentColumnFit({
      paneWidth, contentRight, columnWidth: columnWidth.value, fitted: columnFits.value,
    })
  }

  const measureFrame = useFrameBatch(measure)
  // 只看宽度变化，打字撑高正文不用重量。
  const lastWidths = new WeakMap<Element, number>()
  const resizeObserver = new ResizeObserver(entries => {
    const widthChanged = entries.map(entry => {
      const previous = lastWidths.get(entry.target)
      lastWidths.set(entry.target, entry.contentRect.width)
      return previous !== entry.contentRect.width
    })
    if (widthChanged.includes(true)) measureFrame.request()
  })
  const layer = shallowRef<HTMLElement | null>(null)
  let shell: HTMLElement | null = null
  // 编辑器先于外层窗格挂进页面，等下一帧再找它所在的滚动容器和浮层。
  const observeFrame = useFrameBatch(() => {
    shell = resolveEditorScrollRoot(editor.value)
    if (!editor.value || !shell) return
    layer.value = findCommentLayer(editor.value)
    resizeObserver.observe(shell)
    resizeObserver.observe(editor.value.view.dom)
    shell.addEventListener('click', leaveActiveThread)
  })
  watch(editor, (current, _previous, onCleanup) => {
    if (!current) return
    observeFrame.request()
    onCleanup(() => {
      layer.value = null
      resizeObserver.disconnect()
      shell?.removeEventListener('click', leaveActiveThread)
    })
  }, { immediate: true })
  // 评论可能早于第一次尺寸通知到达。先量好再显示，窄窗格里不会先排出一列再拆掉。
  watch(() => threadsByBlock.value.size > 0, hasThreads => { if (hasThreads) measure() }, { flush: 'sync' })

  // ---- 弹出卡片 ----

  const openBlockId = shallowRef<string | null>(null)
  const handles = shallowReactive(new Map<string, HTMLElement>())
  const popoverBlockId = computed(() => {
    if (surface.value.column) return null
    // 列表打开时已有的评论在列表里看，只有写新的一条才弹出来。
    return draft.value?.blockId ?? (surface.value.popover ? openBlockId.value : null)
  })
  const popoverAnchor = computed(() => (popoverBlockId.value ? handles.get(popoverBlockId.value) ?? null : null))

  function openPopover(blockId: string): void {
    openBlockId.value = blockId
    const threads = threadsByBlock.value.get(blockId) ?? []
    // 只有一条时直接打开它，不用再点一次。
    if (threads.length === 1) activeThreadId.value = threads[0].id
  }

  function closePopover(): void {
    settleDraft()
    openBlockId.value = null
    activeThreadId.value = null
  }

  // 点标记、写新评论、从别处定位、切到图标显示时，正在看或正在写的那条都要打开它所在的卡片；
  // 切回列时卡片关掉，仍看着那一条。
  watch([() => surface.value.popover, heldBlockId], ([popover, blockId]) => {
    if (!popover) openBlockId.value = null
    else if (blockId && (draft.value || threadsByBlock.value.has(blockId))) openBlockId.value = blockId
  })
  // 编辑器换文档时是复用的，上一份打开的卡片不带到下一份。
  watch(controller, () => { openBlockId.value = null })
  // 最后一条解决、删除后没有可显示的内容。
  watch(() => openBlockId.value && !draft.value && !threadsByBlock.value.has(openBlockId.value), empty => {
    if (empty) openBlockId.value = null
  })

  // ---- 写新评论 ----

  function startDraft(target: AnnotationTarget): string | null {
    settleDraft()
    // 隐藏着的时候写评论，写完看不到，会以为没写上。
    if (view.display === 'hidden') view.setDisplay('cards')
    // 选中的字从这里起由评论标记表示。选区留着，写完点回正文时会被重新选上，再打字就把这几个字盖掉了。
    if (target.quote) editor.value?.commands.setTextSelection(editor.value.state.selection.to)
    const draftId = opened.value?.startDraft(target) ?? null
    if (draftId) activeThreadId.value = null
    return draftId
  }

  /** 写进正文以后，正文里 @ 了 Agent 就交出去。点外面收尾和按回车一样，都算写完了。 */
  function placeDraft(place: () => void): void {
    const target = controller.value
    const written = draft.value
    place()
    if (!target || !written?.body.trim() || draft.value?.id === written.id) return
    handOverMentionedComment({ controller: target, agents: agents.value, threadId: written.id, body: written.body })
    useCommentDraftStore().clearDraft(written.id)
  }

  function settleDraft(): void {
    placeDraft(() => opened.value?.settleDraft())
  }

  /** 用键盘写完或取消时，光标回到这一段末尾，方便接着写。 */
  function returnCursor(blockId: string): void {
    if (editor.value) void positionCursorAtBlockEndWithHandshake(editor.value, blockId)
  }

  function submitDraft(): void {
    const blockId = draft.value?.blockId
    placeDraft(() => opened.value?.submitDraft())
    if (blockId && !draft.value) returnCursor(blockId)
  }

  function cancelDraft(): void {
    const blockId = draft.value?.blockId
    opened.value?.cancelDraft()
    if (blockId) returnCursor(blockId)
  }

  const draftIndex = computed(() => {
    const current = draft.value
    if (!editor.value || !current) return 0
    const anchors = readAnnotationAnchors(editor.value.state)
    // 整段的评论排在最前，和已有的几条比较文字先后；同一处的新评论排在后面。
    const start = (id: string) => anchors.get(id)?.range?.from ?? 0
    return (threadsByBlock.value.get(current.blockId) ?? []).filter(thread => start(thread.id) <= start(current.id)).length
  })

  // 在捕获阶段收尾：点的可能是同一组里的另一行，要赶在卡片因此变高变矮之前让那次点击照常生效。
  function settleOutside(event: MouseEvent): void {
    const composer = draft.value && document.querySelector(COMPOSER_SELECTOR)
    // 选 Agent 的名单挂在 body 上，点它仍算在输入框里。
    if (composer && event.target instanceof Element && containsWithControlledPopups(composer, event.target)) return
    if (draft.value) settleDraft()
  }
  window.addEventListener('click', settleOutside, { capture: true })

  /** 点正文别处收起正在看的评论。列表打开时不收：对照列表改正文，列表里那条要留着。 */
  function leaveActiveThread(event: MouseEvent): void {
    if (!surface.value.column || (event.target instanceof Element && event.target.closest(COMMENT_SURFACE_SELECTOR))) return
    // 拖选文字松手时也有 click，这时用户在选字。
    if (document.getSelection()?.isCollapsed === false) return
    activeThreadId.value = null
  }

  function activateHandle(blockId: string): void {
    const threads = threadsByBlock.value.get(blockId)
    if (!surface.value.icons || !threads) startDraft({ blockId })
    else if (!surface.value.popover) activeThreadId.value = threads[0].id
    else if (openBlockId.value === blockId) closePopover()
    else {
      closePopover()
      openPopover(blockId)
    }
  }

  function registerHandle(blockId: string, element: HTMLElement): () => void {
    handles.set(blockId, element)
    return () => {
      // 同一段的图标换挂载点时，新图标可能先登记；只注销自己。
      if (handles.get(blockId) === element) handles.delete(blockId)
    }
  }

  const emphasis = useCommentEmphasis({
    editor, surface, draft, activeThread, activeThreadId,
    popoverThreads: computed(() => (openBlockId.value ? threadsByBlock.value.get(openBlockId.value) ?? [] : [])),
    threads: computed(() => controller.value?.threads.value ?? []),
  })

  onScopeDispose(() => {
    window.removeEventListener('click', settleOutside, { capture: true })
    resizeObserver.disconnect()
  })

  return {
    controller, agents, agentRuns, surface, layer, columnWidth, threadsByBlock, activeThreadId, heldBlockId, draft, draftIndex,
    hoveredThreadIds: emphasis.hoveredThreadIds,
    setHoveredThread: emphasis.setHoveredThread,
    popoverBlockId, popoverAnchor, closePopover, activateHandle, registerHandle,
    startDraft, submitDraft, cancelDraft,
    writeDraft: body => opened.value?.writeDraft(body),
  }
}

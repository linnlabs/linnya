import type { Editor } from '@tiptap/core'
import { computed, ref, shallowReactive, shallowRef, type ShallowRef } from 'vue'
import {
  createMarkdownAnnotation,
  DocumentCommentBodySchema,
  writeMarkdownAnnotationAuthor,
  type DocumentCommentFailureCode,
  type DocumentCommentQuote,
  type DocumentCommentThread,
  type MarkdownAnnotation,
} from '@app/schemas'
import {
  registerDocumentComments,
  type DocumentCommentActionResult,
  type DocumentCommentsController,
} from '@/domains/comments'
import { generateannotationId, generatePrefixedId } from '../../../../../shared/utils/idUtils'
import type { CommentDraft } from '../definitions/editorComments'
import {
  forgetAnnotationDraft,
  readAnchoredQuote,
  readAnnotationAnchors,
  trackAnnotationDraft,
} from '../extensions/AnnotationAnchorExtension'
import { locateQuote } from '../functions/annotationQuote'
import {
  describeRemovedComment,
  insertAfterPrevious,
  locateComment,
  type LocatedComment,
  type RemovedComment,
} from '../functions/annotationComments'
import {
  readAnnotationsFromDocument,
  readRootAnnotations,
  writeRootAnnotations,
  type DocumentOwnedAnnotation,
} from '../functions/annotationDocumentState'
import { createAnnotationThreadReader } from '../functions/annotationThreads'
import type { AnnotationTarget } from '../functions/resolveAnnotationTarget'
import { readRootId } from '../functions/annotationAnchors'
import { revealAnnotation } from './revealAnnotation'

/** 打开着的一份文档的评论：对外的接口，加上只有编辑器自己用的草稿。 */
export interface OpenedComments {
  readonly controller: DocumentCommentsController
  /** 正在写的那条。跟着文档走，所以窗格变宽变窄、换显示方式、远端更新重装正文都不会丢。 */
  readonly draft: Readonly<ShallowRef<CommentDraft | null>>
  startDraft(target: AnnotationTarget): string | null
  writeDraft(body: string): void
  cancelDraft(): void
  /** 写进正文并立即保存；写不成时文字留着，原因记在草稿上。 */
  submitDraft(): void
  /**
   * 离开正在写的这条：有内容就写进正文，空的取消。写不成时返回 false，文字和原因都留着。
   * 切换、关闭文档时传 `save: false`：离开流程接着就会保存，另外要求的保存会排到文档关闭之后，找不到文档而报错。
   */
  settleDraft(options?: { readonly save: boolean }): boolean
  refresh(): void
  close(): void
}

/** 编辑器换文档时是复用的，每次打开都有自己的一份。 */
const opened = shallowReactive(new WeakMap<Editor, OpenedComments>())

/** 评论的内容不合要求（空的、太长）时返回 null，与后端用同一份合同判断。 */
function readBody(body: string): string | null {
  const parsed = DocumentCommentBodySchema.safeParse(body)
  return parsed.success ? parsed.data : null
}

function createEditorComments(editor: Editor, documentId: string, save?: () => Promise<boolean>): OpenedComments {
  const readThreads = createAnnotationThreadReader()
  const read = () => readThreads(editor.state.doc, readAnnotationAnchors(editor.state))
  const threads = shallowRef<readonly DocumentCommentThread[]>(read())
  const draft = shallowRef<CommentDraft | null>(null)
  const removed = new Map<string, RemovedComment>()
  let closed = false
  /** 最近一次要求的保存。评论写进正文的同时就排上了保存，等它就是等到后端读得到。 */
  let saved: Promise<boolean> = Promise.resolve(true)

  /** 一次操作：成功返回 null，做不成返回原因。文档关掉后编辑器里已经是别的文档，不能再写。 */
  function apply(operation: () => DocumentCommentFailureCode | null): DocumentCommentFailureCode | null {
    if (closed || editor.isDestroyed) return 'document_not_found'
    const before = editor.state.doc
    const code = operation()
    // 不等保存完成：保存失败由保存入口提示并重试，评论已经写进正文，不能让用户再写一遍。
    if (editor.state.doc !== before && save) saved = save()
    return code
  }

  async function run(operation: () => DocumentCommentFailureCode | null): Promise<DocumentCommentActionResult> {
    const code = apply(operation)
    return code === null ? { ok: true } : { ok: false, code }
  }

  function write(position: number, annotations: readonly MarkdownAnnotation[]): null {
    editor.view.dispatch(writeRootAnnotations(editor.state.tr, position, annotations))
    return null
  }

  function update({ position, annotations, annotation }: LocatedComment, change: Partial<MarkdownAnnotation>): null {
    const next = { ...annotation, ...change, updatedAt: new Date().toISOString() }
    return write(position, annotations.map(value => value === annotation ? next : value))
  }

  function findRoot(blockId: string): { position: number; index: number } | null {
    let found: { position: number; index: number } | null = null
    editor.state.doc.forEach((root, position, index) => { if (readRootId(root) === blockId) found = { position, index } })
    return found
  }

  function append(
    root: { position: number; index: number },
    { id, content, quote }: { id: string; content: string; quote: DocumentCommentQuote | null },
  ): null {
    return write(root.position, [...readRootAnnotations(editor.state.doc.child(root.index)), createMarkdownAnnotation({
      id,
      content,
      ...writeMarkdownAnnotationAuthor({ kind: 'user' }),
      timestamp: new Date().toISOString(),
      ...(quote ? { quote } : {}),
    })])
  }

  function trackDraft({ id, blockId, quote }: CommentDraft): void {
    if (quote) editor.view.dispatch(trackAnnotationDraft(editor.state, { id, blockId, quote }))
  }

  function startDraft({ blockId, quote }: AnnotationTarget): string | null {
    if (closed || !findRoot(blockId)) return null
    draft.value = { id: generateannotationId(), blockId, quote: quote ?? null, body: '', error: null }
    trackDraft(draft.value)
    return draft.value.id
  }

  function cancelDraft(): void {
    const current = draft.value
    draft.value = null
    if (current?.quote && !editor.isDestroyed) editor.view.dispatch(forgetAnnotationDraft(editor.state, current.id))
  }

  function placeDraft(): DocumentCommentFailureCode | null {
    const current = draft.value
    if (!current) return null
    const content = readBody(current.body)
    const root = findRoot(current.blockId)
    if (content === null || !root) {
      const error = content === null ? 'comment_failed' : 'part_not_found'
      draft.value = { ...current, error }
      return error
    }
    draft.value = null
    // 写的时候那几个字可能改过，按现在的样子记；已经删掉了也照样保存，界面写明“原文已改动”，不丢用户写的话。
    const quote = current.quote && (readAnchoredQuote(editor.state, current.id) ?? current.quote)
    return append(root, { id: current.id, content, quote })
  }

  function settleDraft(options = { save: true }): boolean {
    if (!draft.value?.body.trim()) cancelDraft()
    else if (options.save) apply(placeDraft)
    else placeDraft()
    return draft.value === null
  }

  /** 正在写的评论跟着它说的那几个字换段落；段落删掉了就没有地方可写。 */
  function followDraft(): void {
    const current = draft.value
    if (!current) return
    const anchor = readAnnotationAnchors(editor.state).get(current.id)
    const blockId = anchor?.blockId ?? current.blockId
    if (!findRoot(blockId)) return cancelDraft()
    if (blockId !== current.blockId) draft.value = { ...current, blockId }
    // 正文整篇重装后位置跟踪从头开始，它只认得正文里的评论，正在写的要重新登记。
    if (!anchor) trackDraft(current)
  }

  /** 段落被合掉或拆开后，跟着那几个字找到它现在的段落；整段的评论只认原来那一段。 */
  function findRestorePosition({ blockId, content }: RemovedComment): number | null {
    const range = content.kind === 'thread' ? readAnnotationAnchors(editor.state).get(content.annotation.id)?.range : null
    if (!range) return findRoot(blockId)?.position ?? null
    const resolved = editor.state.doc.resolve(range.from)
    return resolved.depth === 0 ? null : resolved.before(1)
  }

  function restoreComment(commentId: string): DocumentCommentFailureCode | null {
    const comment = removed.get(commentId)
    if (!comment) return 'comment_not_found'
    const { content, previousIds } = comment
    if (content.kind === 'reply') {
      const thread = locateComment(editor.state.doc, content.threadId)
      if (!thread) return 'comment_not_found'
      update(thread, { replies: insertAfterPrevious(thread.annotation.replies, content.reply, previousIds) })
    } else {
      const position = findRestorePosition(comment)
      const root = position === null ? null : editor.state.doc.nodeAt(position)
      if (position === null || !root) return 'part_not_found'
      write(position, insertAfterPrevious(readRootAnnotations(root), content.annotation, previousIds))
    }
    removed.delete(commentId)
    return null
  }

  const controller: DocumentCommentsController = {
    documentId,
    // 正文载入以后才登记，没有“正在读”和“读不到”。
    loadState: computed(() => 'ready'),
    threads: computed(() => threads.value),
    activeThreadId: ref(null),

    create: ({ part, quote, body }) => run(() => {
      const content = readBody(body)
      if (content === null) return 'comment_failed'
      const { doc } = editor.state
      const root = findRoot(part)
      if (!root) return 'part_not_found'
      if (quote && !locateQuote(doc, root.index, root.position, quote)?.intact) return 'quote_not_found'
      return append(root, { id: generateannotationId(), content, quote })
    }),

    reply: (threadId, body) => run(() => {
      const content = readBody(body)
      if (content === null) return 'comment_failed'
      const thread = locateComment(editor.state.doc, threadId)
      if (!thread || thread.reply) return 'comment_not_found'
      return update(thread, { replies: [...thread.annotation.replies, {
        id: generatePrefixedId('anno-reply'), content, createdAt: new Date().toISOString(),
        ...writeMarkdownAnnotationAuthor({ kind: 'user' }),
      }] })
    }),

    edit: (commentId, body) => run(() => {
      const content = readBody(body)
      if (content === null) return 'comment_failed'
      const comment = locateComment(editor.state.doc, commentId)
      if (!comment) return 'comment_not_found'
      const { annotation, reply } = comment
      return update(comment, reply
        ? { replies: annotation.replies.map(value => value === reply ? { ...value, content } : value) }
        : { content })
    }),

    remove: commentId => run(() => {
      const comment = locateComment(editor.state.doc, commentId)
      if (!comment) return 'comment_not_found'
      const { annotation, annotations, position, reply } = comment
      // 删掉以后正文还会改，按现在的样子记下原文，重装过正文也找得回来。
      const quote = readAnchoredQuote(editor.state, annotation.id)
      removed.set(commentId, describeRemovedComment(reply || !quote ? comment : {
        ...comment, annotation: { ...annotation, quote },
      }))
      return reply
        ? update(comment, { replies: annotation.replies.filter(value => value !== reply) })
        : write(position, annotations.filter(value => value !== annotation))
    }),

    restore: commentId => run(() => restoreComment(commentId)),

    setResolved: (threadIds, resolved) => run(() => {
      const { doc, tr } = editor.state
      const found = new Set<string>()
      const at = new Date().toISOString()
      doc.forEach((root, position) => {
        const annotations = readRootAnnotations(root)
        const next = annotations.map(annotation => {
          if (!threadIds.includes(annotation.id)) return annotation
          found.add(annotation.id)
          if ((annotation.state === 'resolved') === resolved) return annotation
          return { ...annotation, state: resolved ? 'resolved' as const : 'confirmed' as const, resolvedAt: resolved ? at : null, updatedAt: at }
        })
        if (next.some((annotation, index) => annotation !== annotations[index])) writeRootAnnotations(tr, position, next)
      })
      // 有一条已经不在了就都不改，与后端一致，免得以为全部处理完。
      if (threadIds.some(threadId => !found.has(threadId))) return 'comment_not_found'
      if (tr.docChanged) editor.view.dispatch(tr)
      return null
    }),

    async whenSaved() {
      if (await saved) return true
      // 上次没存上，重试时再存一次；文档已经关掉时要求的保存会落到别的文档上，只能算没存好。
      if (closed || !save) return false
      saved = save()
      return saved
    },

    async reveal(threadId) {
      if (closed || editor.isDestroyed) return false
      const thread = locateComment(editor.state.doc, threadId)
      if (!thread) return false
      controller.activeThreadId.value = threadId
      return revealAnnotation(editor, threadId, thread.blockId)
    },
  }

  const refresh = () => {
    followDraft()
    const next = read()
    if (next === threads.value) return
    threads.value = next
    const active = controller.activeThreadId
    if (active.value !== null && !next.some(thread => thread.id === active.value)) active.value = null
  }
  const handleTransaction = ({ transaction }: { transaction: { docChanged: boolean } }) => {
    if (transaction.docChanged) refresh()
  }
  editor.on('transaction', handleTransaction)
  const unregister = registerDocumentComments(controller)

  const close = () => {
    closed = true
    editor.off('transaction', handleTransaction)
    editor.off('destroy', close)
    unregister()
    opened.delete(editor)
  }
  editor.on('destroy', close)
  return {
    controller, draft, startDraft, cancelDraft, settleDraft, refresh, close,
    submitDraft: () => { apply(placeDraft) },
    writeDraft: body => { if (draft.value) draft.value = { ...draft.value, body, error: null } },
  }
}

export function readOpenedComments(editor: Editor): OpenedComments | null {
  return opened.get(editor) ?? null
}

/** 切换、关闭文档前调用：正在写的评论先写进正文。写不成时返回 false，人要留在这份文档里。 */
export function settleCommentDraft(editor: Editor): boolean {
  return readOpenedComments(editor)?.settleDraft({ save: false }) ?? true
}

/** 打开着的文档里的批注原样，审阅结果要用到里面的审阅信息。评论有变化时调用它的计算属性会重算。 */
export function readOpenedAnnotations(editor: Editor): readonly DocumentOwnedAnnotation[] {
  return readOpenedComments(editor)?.controller.threads.value.length ? readAnnotationsFromDocument(editor.state.doc) : []
}

/** 正文装好以后调用。同一份文档重装时沿用原来的接口，正在看的那一条和“撤回”都还在。 */
export function publishEditorComments(editor: Editor, documentId: string, save?: () => Promise<boolean>): void {
  const current = opened.get(editor)
  if (current?.controller.documentId === documentId) {
    current.refresh()
    return
  }
  current?.close()
  opened.set(editor, createEditorComments(editor, documentId, save))
}

/** 切换、关闭文档时调用：之后拿着旧接口的界面所有操作都返回失败，不会写进新的文档。 */
export function withdrawEditorComments(editor: Editor): void {
  opened.get(editor)?.close()
}

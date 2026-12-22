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
  readKnownAnnotation,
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
  readRootAnnotations,
  writeRootAnnotations,
} from '../functions/annotationDocumentState'
import { createAnnotationThreadReader } from '../functions/annotationThreads'
import type { DetachedAnnotationChange } from '../functions/rebaseAnnotatedDocument'
import type { AnnotationTarget } from '../functions/resolveAnnotationTarget'
import { readRootId } from '../functions/annotationAnchors'
import { createDetachedComments, type DetachedCommentCommand } from './detachedComments'
import { revealAnnotation } from './revealAnnotation'

/** 打开着的一份文档的评论：对外的接口，加上只有编辑器自己用的草稿。 */
export interface OpenedComments {
  readonly controller: DocumentCommentsController
  /** 正在写的那条。跟着文档走，所以窗格变宽变窄、换显示方式、文档在别处更新都不会丢。 */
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
  /** 打开或跟上别处的更新，正文装好以后调用。 */
  install(versionNumber: number): void
  /** 编辑器跟上了一个正文版本；`own` 是自己存的，不用为它请后端再读一遍评论。 */
  followVersion(versionNumber: number, own: boolean): void
  /** 段落在别处没了，还没存的改动写到评论表里那一条上；返回写不成的原因。 */
  applyDetached(changes: readonly DetachedAnnotationChange[]): Promise<DocumentCommentFailureCode | null>
  close(): void
}

/** 编辑器换文档时是复用的，每次打开都有自己的一份。 */
const opened = shallowReactive(new WeakMap<Editor, OpenedComments>())

/** 评论的内容不合要求（空的、太长）时返回 null，与后端用同一份合同判断。 */
function readBody(body: string): string | null {
  const parsed = DocumentCommentBodySchema.safeParse(body)
  return parsed.success ? parsed.data : null
}

/** 立即保存正文，返回有没有存成。 */
type SaveComments = () => Promise<boolean>

function createEditorComments(editor: Editor, documentId: string, save?: SaveComments): OpenedComments {
  const readThreads = createAnnotationThreadReader()
  const draft = shallowRef<CommentDraft | null>(null)
  /** 写到一半时段落没了：先收着，段落回来再接着写。 */
  let parkedDraft: CommentDraft | null = null
  const removed = new Map<string, RemovedComment>()
  /** 在“内容已删除”的那几条里删掉的，撤回要找评论表。 */
  const removedFromTable = new Set<string>()
  let closed = false
  /** 正文里的讨论。 */
  let placed: readonly DocumentCommentThread[] = []
  const threads = shallowRef<readonly DocumentCommentThread[]>([])
  const detached = createDetachedComments({
    editor, documentId, wasRemoved: threadId => removed.has(threadId), onChanged: () => publish(),
  })
  /** 最近一次要求的保存。评论写进正文的同时就排上了保存，等它就是等到后端读得到。 */
  let saved: Promise<boolean> = Promise.resolve(true)

  function saveNow(): Promise<boolean> {
    if (save) saved = save()
    return saved
  }

  /** 一次操作：成功返回 null，做不成返回原因。文档关掉后编辑器里已经是别的文档，不能再写。 */
  function apply(operation: () => DocumentCommentFailureCode | null): DocumentCommentFailureCode | null {
    if (closed || editor.isDestroyed) return 'document_not_found'
    const before = editor.state.doc
    const code = operation()
    // 不等保存完成：保存失败由保存入口提示并重试，评论已经写进正文，不能让用户再写一遍。
    if (editor.state.doc !== before) void saveNow()
    return code
  }

  async function run(operation: () => DocumentCommentFailureCode | null): Promise<DocumentCommentActionResult> {
    const code = apply(operation)
    return code === null ? { ok: true } : { ok: false, code }
  }

  /**
   * 段落没了的评论在评论表里改。先等正文存好：后端还没收到这次删除时，会写到旧正文里那一条上。
   * 等的时候段落可能被撤销回来，所以每次都看评论现在在哪。
   */
  async function runWherever(
    target: { readonly detached: () => boolean; readonly placed: () => boolean },
    command: DetachedCommentCommand,
    operation: () => DocumentCommentFailureCode | null,
  ): Promise<DocumentCommentActionResult> {
    if (closed || !target.detached()) return run(operation)
    if (!await saveNow()) return { ok: false, code: 'comment_failed' }
    if (closed || !target.detached()) return run(operation)
    const result = await detached.apply(command)
    // 评论表里已经改好；段落这时回来了，正文里那条也要改，编号相同，保存时后端认得出是同一条。
    return result.ok && !closed && target.placed() ? run(operation) : result
  }

  const whereIs = (commentId: string) => ({
    detached: () => detached.has(commentId),
    placed: () => locateComment(editor.state.doc, commentId) !== null,
  })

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
    parkedDraft = null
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

  /** 正在写的评论跟着它说的那几个字换段落；段落删掉了就没有地方可写，回来时接着写。 */
  function followDraft(): void {
    const current = draft.value
    if (!current) {
      if (!parkedDraft || !findRoot(parkedDraft.blockId)) return
      draft.value = parkedDraft
      parkedDraft = null
      return trackDraft(draft.value)
    }
    const anchor = readAnnotationAnchors(editor.state).get(current.id)
    const blockId = anchor?.blockId ?? current.blockId
    if (!findRoot(blockId)) {
      parkedDraft = current.body.trim() ? current : null
      return cancelDraft()
    }
    if (blockId !== current.blockId) draft.value = { ...current, blockId }
  }

  /** 段落被合掉或拆开后，跟着那几个字找到它现在的段落；整段的评论只认原来那一段。 */
  function findRestorePosition({ blockId, content }: RemovedComment): number | null {
    const range = content.kind === 'thread' ? readAnnotationAnchors(editor.state).get(content.annotation.id)?.range : null
    if (!range) return findRoot(blockId)?.position ?? null
    const resolved = editor.state.doc.resolve(range.from)
    return resolved.depth === 0 ? null : resolved.before(1)
  }

  /** 撤回时正文里有没有地方可放。 */
  function canRestoreHere(commentId: string): boolean {
    const comment = removed.get(commentId)
    if (!comment) return false
    return comment.content.kind === 'reply'
      ? locateComment(editor.state.doc, comment.content.threadId) !== null
      : findRestorePosition(comment) !== null
  }

  /** 段落没了的一条评论。段落先回来、用户才点撤回时，要按它放回正文；打开文档前就没了段落的，编辑器放不回去。 */
  function describeDetached(commentId: string): { readonly comment: RemovedComment | null } | null {
    if (!detached.has(commentId)) return null
    const thread = detached.threads().find(({ id, replies }) => id === commentId || replies.some(reply => reply.id === commentId))
    const known = thread && readKnownAnnotation(editor.state, thread.id)
    if (!known) return { comment: null }
    const { blockId, annotation } = known
    const reply = annotation.replies.find(({ id }) => id === commentId) ?? null
    return { comment: describeRemovedComment({ position: 0, blockId, annotations: [annotation], annotation, reply }) }
  }

  function markResolved(threadIds: readonly string[], resolved: boolean): DocumentCommentFailureCode | null {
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
    if (threadIds.some(threadId => !found.has(threadId))) return 'comment_not_found'
    if (tr.docChanged) editor.view.dispatch(tr)
    return null
  }

  function restoreComment(commentId: string): DocumentCommentFailureCode | null {
    const comment = removed.get(commentId)
    if (!comment) return 'comment_not_found'
    // 删掉以后别处又在上面写了话，合并时已经留下，不能再放一条。
    if (locateComment(editor.state.doc, commentId)) {
      removed.delete(commentId)
      return null
    }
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
    // 正文载入以后才登记，没有“正在读”和“读不到”。段落没了的那几条随后从后端补上。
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

    async reply(threadId, body) {
      const content = readBody(body)
      if (content === null) return { ok: false, code: 'comment_failed' }
      const id = generatePrefixedId('anno-reply')
      return runWherever(whereIs(threadId), { type: 'reply', threadId, commentId: id, body: content }, () => {
        const thread = locateComment(editor.state.doc, threadId)
        if (!thread || thread.reply) return 'comment_not_found'
        // 等结果时段落撤销回来，可能已经带着这句。
        if (thread.annotation.replies.some(reply => reply.id === id)) return null
        return update(thread, { replies: [...thread.annotation.replies, {
          id, content, createdAt: new Date().toISOString(), ...writeMarkdownAnnotationAuthor({ kind: 'user' }),
        }] })
      })
    },

    async edit(commentId, body) {
      const content = readBody(body)
      if (content === null) return { ok: false, code: 'comment_failed' }
      return runWherever(whereIs(commentId), { type: 'edit', commentId, body: content }, () => {
        const comment = locateComment(editor.state.doc, commentId)
        if (!comment) return 'comment_not_found'
        const { annotation, reply } = comment
        return update(comment, reply
          ? { replies: annotation.replies.map(value => value === reply ? { ...value, content } : value) }
          : { content })
      })
    },

    async remove(commentId) {
      // 删完账本里就没有这条回复了，先记下。
      const remembered = describeDetached(commentId)
      const result = await runWherever(whereIs(commentId), { type: 'delete', commentId }, () => {
        const comment = locateComment(editor.state.doc, commentId)
        if (!comment) return 'comment_not_found'
        const { annotation, annotations, position, reply } = comment
        // 删掉以后正文还会改，按现在的样子记下原文，那一段整块换过也找得回来。
        const quote = readAnchoredQuote(editor.state, annotation.id)
        removed.set(commentId, describeRemovedComment(reply || !quote ? comment : {
          ...comment, annotation: { ...annotation, quote },
        }))
        return reply
          ? update(comment, { replies: annotation.replies.filter(value => value !== reply) })
          : write(position, annotations.filter(value => value !== annotation))
      })
      if (result.ok && remembered) {
        removedFromTable.add(commentId)
        if (remembered.comment && !removed.has(commentId)) removed.set(commentId, remembered.comment)
      }
      return result
    },

    async restore(commentId) {
      const result = await runWherever({
        detached: () => removedFromTable.has(commentId) && !canRestoreHere(commentId),
        placed: () => canRestoreHere(commentId),
      }, { type: 'restore', commentId }, () => restoreComment(commentId))
      if (result.ok) {
        removed.delete(commentId)
        removedFromTable.delete(commentId)
      }
      return result
    },

    async setResolved(threadIds, resolved) {
      const known = new Set(threads.value.map(thread => thread.id))
      // 有一条已经不在了就都不改，与后端一致，免得以为全部处理完。
      if (threadIds.some(threadId => !known.has(threadId))) return run(() => 'comment_not_found')
      const isPlaced = (threadId: string) => placed.some(thread => thread.id === threadId)
      const outside = threadIds.filter(detached.has)
      const inside = threadIds.filter(isPlaced)
      if (outside.length > 0) {
        const result = await runWherever({
          detached: () => outside.some(detached.has), placed: () => outside.some(isPlaced),
        }, { type: 'set_resolved', threadIds: outside, resolved }, () => markResolved(outside.filter(isPlaced), resolved))
        if (!result.ok) return result
      }
      return inside.length > 0 ? run(() => markResolved(inside, resolved)) : { ok: true }
    },

    async whenSaved() {
      if (await saved) return true
      // 上次没存上，重试时再存一次；文档已经关掉时要求的保存会落到别的文档上，只能算没存好。
      return closed ? false : saveNow()
    },

    async reveal(threadId) {
      if (closed || editor.isDestroyed) return false
      const thread = locateComment(editor.state.doc, threadId)
      if (!thread) return false
      controller.activeThreadId.value = threadId
      return revealAnnotation(editor, threadId, thread.blockId)
    },
  }

  function publish(): void {
    const next = detached.threads().length === 0 ? placed : [...placed, ...detached.threads()]
    threads.value = next
    const active = controller.activeThreadId
    if (active.value !== null && !next.some(thread => thread.id === active.value)) active.value = null
  }

  /** 每次正文变化都调用。没有一条评论受影响时在这里就结束，不看段落。 */
  function refresh(): void {
    followDraft()
    const next = readThreads(editor.state.doc, readAnnotationAnchors(editor.state))
    if (next === placed) return
    placed = next
    detached.follow(next)
    publish()
  }
  refresh()

  const handleTransaction = ({ transaction }: { transaction: { docChanged: boolean } }) => {
    if (transaction.docChanged) refresh()
  }
  editor.on('transaction', handleTransaction)
  const unregister = registerDocumentComments(controller)

  const close = () => {
    closed = true
    detached.close()
    editor.off('transaction', handleTransaction)
    editor.off('destroy', close)
    unregister()
    opened.delete(editor)
  }
  editor.on('destroy', close)
  return {
    controller, draft, startDraft, cancelDraft, settleDraft, close,
    install: versionNumber => {
      refresh()
      detached.install(versionNumber)
    },
    followVersion: detached.followVersion,
    async applyDetached(changes) {
      let failure: DocumentCommentFailureCode | null = null
      for (const change of changes) {
        const result = await detached.apply(change)
        if (!result.ok) failure = result.code
      }
      return failure
    },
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

/** 正文装好以后调用。同一份文档在别处更新后沿用原来的接口，正在看的那一条和“撤回”都还在。 */
export function publishEditorComments(
  editor: Editor, documentId: string, options: { readonly versionNumber: number; readonly save?: SaveComments },
): void {
  let current = opened.get(editor)
  if (current?.controller.documentId !== documentId) {
    current?.close()
    current = createEditorComments(editor, documentId, options.save)
    opened.set(editor, current)
  }
  current.install(options.versionNumber)
}

/** 编辑器里的正文跟上了数据库的一个版本以后调用；`own` 是编辑器自己存的。 */
export function followDocumentVersion(editor: Editor, versionNumber: number, own: boolean): void {
  opened.get(editor)?.followVersion(versionNumber, own)
}

/** 正文装好以后调用：合并时段落已经没了，本地还没存的评论改动写进评论表，否则跟着段落一起丢掉。 */
export async function applyDetachedChanges(
  editor: Editor, changes: readonly DetachedAnnotationChange[],
): Promise<DocumentCommentFailureCode | null> {
  return changes.length === 0 ? null : await opened.get(editor)?.applyDetached(changes) ?? null
}

/** 切换、关闭文档时调用：之后拿着旧接口的界面所有操作都返回失败，不会写进新的文档。 */
export function withdrawEditorComments(editor: Editor): void {
  opened.get(editor)?.close()
}

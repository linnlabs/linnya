import type { Editor } from '@tiptap/core'
import type { DocumentCommentCommand, DocumentCommentThread } from '@app/schemas'
import { documentCommentsIpc, type DocumentCommentActionResult } from '@/domains/comments'
import { subscribeToWorkspaceMutation } from '@shared/ipc/workspaceMutationSubscription'
import { recordStoredAnnotations } from '../extensions/AnnotationAnchorExtension'
import { followDetachedThreads, keepShownTarget, mergeStoredThreads, sortDetachedThreads } from '../functions/detachedThreads'

type Threads = readonly DocumentCommentThread[]

/** 新增总要写在还在的段落上，不会用到这里。 */
export type DetachedCommentCommand = Exclude<DocumentCommentCommand, { type: 'create' }>

/** 段落没了、评论还在的那几条。正文里没有它们的位置，后端转存在评论表里。 */
export interface DetachedComments {
  readonly threads: () => Threads
  /** 编号可以是讨论，也可以是其中的回复。 */
  readonly has: (commentId: string) => boolean
  /** 正文里的讨论变了：没了段落的留下，回来的去掉。 */
  readonly follow: (placed: Threads) => void
  /** 正文装好：打开，或同一份文档在别处更新。 */
  readonly install: (versionNumber: number) => void
  /** 编辑器跟上了一个正文版本；`own` 是自己存的。 */
  readonly followVersion: (versionNumber: number, own: boolean) => void
  /** 在评论表里改，结果同时记进列表和账本。调用前要保证后端已经存下没有这一段的正文。 */
  readonly apply: (command: DetachedCommentCommand) => Promise<DocumentCommentActionResult>
  readonly close: () => void
}

const contains = (thread: DocumentCommentThread, commentId: string): boolean => (
  thread.id === commentId || thread.replies.some(reply => reply.id === commentId)
)

export function createDetachedComments(options: {
  readonly editor: Editor
  readonly documentId: string
  /** 用户在编辑器里删掉了这一条，可能还没保存。 */
  readonly wasRemoved: (threadId: string) => boolean
  readonly onChanged: () => void
}): DetachedComments {
  const { editor, documentId, wasRemoved, onChanged } = options
  let threads: Threads = []
  let placed: Threads = []
  let version: number | null = null
  /** 后端存过的讨论。只有它们从后端消失才说明被删掉。 */
  const storedIds = new Set<string>()
  let awaitingSave = false
  let reading = false
  let outdated = false
  let closed = false

  function replace(next: Threads, stored: ReadonlyMap<string, DocumentCommentThread | null>): void {
    const transaction = recordStoredAnnotations(editor.state, stored)
    if (transaction) editor.view.dispatch(transaction)
    if (next.length === threads.length && next.every((thread, index) => thread === threads[index])) return
    threads = next
    onChanged()
  }

  function receive(stored: Threads): void {
    const merged = mergeStoredThreads({
      detached: threads, stored, placed, doc: editor.state.doc,
      wasStored: id => storedIds.has(id), wasRemoved,
    })
    for (const { id } of stored) storedIds.add(id)
    awaitingSave = merged.awaitingSave
    replace(merged.threads, new Map([
      ...merged.threads.filter(thread => stored.some(({ id, anchor }) => id === thread.id && anchor === 'deleted'))
        .map(thread => [thread.id, thread] as const),
      ...merged.droppedIds.map(id => [id, null] as const),
    ]))
  }

  /** 同一时间只有一个请求。读的时候又有变化，拿到的可能是旧的，作废重读。 */
  async function read(initial?: Threads): Promise<void> {
    outdated = true
    if (reading) return
    reading = true
    while (outdated && !closed) {
      outdated = false
      // 首次装入的讨论来自同一份正文快照。补读期间若删段、改批注或收到更新，
      // 需重新核对哪些讨论已保存，不能把本地刚写的讨论也算作后端存过的。
      const installed = initial
      initial = undefined
      const response = await documentCommentsIpc.list(documentId, installed ? 'deleted' : undefined)
      if (closed) return
      if (installed && installed !== placed) outdated = true
      // 读不到时保留现在显示的，失败原因已经记下，下一次变化会再读。
      if (!outdated && response.success) receive(installed ? [...installed, ...response.threads] : response.threads)
    }
    reading = false
  }

  function followVersion(next: number, own: boolean): void {
    // 自己存的版本前面还夹着别的版本，说明保存时合进了别处的改动。
    const foreign = version === null || (own ? next > version + 1 : next !== version)
    version = next
    if (own) for (const { id } of placed) storedIds.add(id)
    // 只是打字引起的保存不会改变评论表，不为它把整份讨论读一遍。
    if (foreign || (own && awaitingSave)) void read()
  }

  // 正文更新由文档会话先处理，等它装好再经 followVersion 过来：读早了，正文里还没有刚加的段落，会误当成已删除。
  const unsubscribe = subscribeToWorkspaceMutation(event => {
    if (event.type === 'workspace.comments.updated' && event.documentId === documentId) void read()
  })

  return {
    threads: () => threads,
    has: commentId => threads.some(thread => contains(thread, commentId)),

    follow(next) {
      threads = followDetachedThreads({ detached: threads, previous: placed, placed: next, doc: editor.state.doc })
      placed = next
    },

    install(versionNumber) {
      const initial = version === null ? placed : undefined
      version = versionNumber
      void read(initial)
    },

    followVersion,

    async apply(command) {
      const targets = command.type === 'set_resolved' ? command.threadIds
        : [command.type === 'reply' ? command.threadId : command.commentId]
      const response = await documentCommentsIpc.apply(documentId, command)
      if (!response.success) return { ok: false, code: response.code }
      if (closed) return { ok: true }
      if (reading) outdated = true

      const present = new Set(placed.map(thread => thread.id))
      const returned = new Set(response.threads.map(thread => thread.id))
      // 撤回一条回复时，手里那条讨论已经没有这句回复，要按返回的讨论编号认，否则会多列出一条。
      const affected = threads.filter(thread => returned.has(thread.id) || targets.some(id => contains(thread, id)))
      const updated = response.threads.map(thread => (
        keepShownTarget(thread, affected.find(({ id }) => id === thread.id))
      ))
      const updatedById = new Map(updated.map(thread => [thread.id, thread]))
      const added = updated.filter(thread => !affected.some(({ id }) => id === thread.id) && !present.has(thread.id))
      const next = threads.flatMap(thread => affected.includes(thread) ? updatedById.get(thread.id) ?? [] : [thread])
      for (const { id } of updated) storedIds.add(id)
      replace(added.length > 0 ? sortDetachedThreads([...next, ...added]) : next, new Map([
        ...affected.map(thread => [thread.id, null] as const),
        ...updated.map(thread => [thread.id, thread] as const),
      ]))
      return { ok: true }
    },

    close() {
      closed = true
      unsubscribe()
    },
  }
}

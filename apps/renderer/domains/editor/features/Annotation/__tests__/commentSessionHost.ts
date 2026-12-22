import { Editor } from '@tiptap/core'
import { closeHistory } from '@tiptap/pm/history'
import { createPinia, setActivePinia } from 'pinia'
import { watch } from 'vue'
import { expect } from 'vitest'
import type {
  DocumentCommentAuthor,
  DocumentCommentCommand,
  DocumentCommentThread,
  WorkspaceMutationEvent,
} from '@app/schemas'
import { createBackendRendererRequestRegistry } from 'src/app-hosts/linnya/adapters/backend-renderer-requests'
import { registerDocumentCommentRequests } from 'src/app-hosts/linnya/adapters/backend-renderer-requests/orchestration/registerDocumentCommentRequests'
import { createCommentTestHost, USER } from 'src/app-hosts/linnya/adapters/document-comments/__tests__/commentTestHost'
import { createWorkspaceDocumentCommentOperations } from 'src/app-hosts/linnya/adapters/document-comments/createWorkspaceDocumentCommentOperations'
import { createMarkdownDocumentStore } from 'src/app-hosts/linnya/application/markdown-image-assets'
import { registerMarkdownDocumentHandlers } from 'src/electron-main/ipc/handlers/workspace/documents/markdown_document/document-ipc'
import {
  clearWorkspaceMutationPublisherForTesting,
  installWorkspaceMutationPublisher,
} from 'src/features/workspace/orchestration/workspaceMutationPublisherRegistry'
import { getAllExtensions } from '../../../core/extensionRegistry'
import {
  beginMarkdownDocumentSession, closeMarkdownDocumentSession, loadMarkdownDocumentSession,
  refreshMarkdownDocumentSession, saveMarkdownDocumentSession,
} from '../../document-session'
import { readOpenedComments } from '../orchestration/editorDocumentComments'

const CHANNELS = [
  'workspace:read-document', 'workspace:commit-markdown-revision', 'document-comments:list', 'document-comments:apply',
]

/** 等所有在途的请求、通知和随后的刷新走完。 */
export const settle = async (): Promise<void> => {
  for (let round = 0; round < 12; round += 1) await new Promise<void>(resolve => { setTimeout(resolve, 0) })
}

/**
 * 正文里的评论的整条链路：真实编辑器、文档会话接真实后端（数据库、转存与取回、命令行和 Agent 的写入），
 * 中间只把进程间通信换成同一进程里的异步调用。每段正文的编号是 `p0`、`p1`……
 */
export function createCommentSessionHost(texts: readonly string[]) {
  const host = createCommentTestHost()
  const listeners = new Set<(event: WorkspaceMutationEvent) => void>()
  const cleanups: Array<() => void | Promise<void>> = []
  const publisher = { publish: (event: WorkspaceMutationEvent) => {
    if (!world.quiet) setTimeout(() => { for (const listener of [...listeners]) listener(event) }, 0)
  } }
  /** 用例里随时可改的外部状况。 */
  const world: {
    requests: string[]
    /** 拦住某一类请求，模拟回得慢；放行前后端照常处理。 */
    hold: { readonly channel: string; readonly until: Promise<void> } | null
    saveFails: boolean
    /** 别处的改动不通知界面，编辑器到保存时才发现。 */
    quiet: boolean
    /** 正文已经存进数据库，结果没有送回来。 */
    loseCommitResponse: boolean
  } = { requests: [], hold: null, saveFails: false, quiet: false, loseCommitResponse: false }

  const store = () => createMarkdownDocumentStore(host.db())
  const documentId = host.workspace().createDocument(host.projectId, '方案.md', null, 'document')
  store().createDocument(documentId, { type: 'doc', content: texts.map((text, index) => ({
    type: 'rootBlock', attrs: { id: `p${index}` },
    content: [{ type: 'baseBlock', attrs: { id: `i${index}` }, content: [{ type: 'text', text }] }],
  })) })

  const registry = createBackendRendererRequestRegistry()
  installWorkspaceMutationPublisher(publisher.publish)
  registerMarkdownDocumentHandlers({ getServices: () => ({ databaseService: host.databaseService() }) }, registry)
  registerDocumentCommentRequests(host.databaseService(), registry, publisher)
  const call = (channel: string) => async (request: unknown) => {
    world.requests.push(channel)
    const response = await registry.invoke(channel, [structuredClone(request)])
    if (world.hold?.channel === channel) await world.hold.until
    if (world.loseCommitResponse && channel === 'workspace:commit-markdown-revision') throw new Error('连接中断')
    return structuredClone(response)
  }
  Object.defineProperty(window, 'electronAPI', { configurable: true, value: {
    ...Object.fromEntries(CHANNELS.map(channel => [channel, call(channel)])),
    onWorkspaceMutation: (listener: (event: WorkspaceMutationEvent) => void) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  } })

  /** 命令行、Agent 或另一个入口写评论，和应用里一样会通知界面。 */
  async function write(command: DocumentCommentCommand, author: DocumentCommentAuthor = USER): Promise<void> {
    const result = await createWorkspaceDocumentCommentOperations({ databaseService: host.databaseService(), publisher })
      .apply(documentId, command, author)
    if (!result.success) throw new Error(result.code)
    // 时间相同时分不出先后，让每条的时间都不同。
    await new Promise<void>(resolve => { setTimeout(resolve, 2) })
  }

  /** 打开文档，和应用里一样接上保存队列与正文更新通知。 */
  async function openDocument() {
    setActivePinia(createPinia())
    const editor = new Editor({ extensions: getAllExtensions({ findReplaceStore: null }) })
    await new Promise<void>(resolve => { editor.on('create', () => resolve()) })
    let dirty = false
    const reported: unknown[] = []
    let queue: Promise<unknown> = Promise.resolve()
    editor.on('update', ({ transaction }) => { if (!transaction.getMeta('internal')) dirty = true })
    const save = (): Promise<boolean> => {
      const run = queue.then(async () => {
        if (!dirty) return true
        if (world.saveFails) return false
        try {
          await saveMarkdownDocumentSession(editor, documentId)
          return true
        } catch (error) {
          reported.push(error)
          return false
        }
      })
      queue = run.catch(() => undefined)
      return run
    }
    const onMutation = (event: WorkspaceMutationEvent) => {
      if (event.type === 'workspace.document.updated') void refreshMarkdownDocumentSession(editor, event.documentId, event.mutationId)
    }
    listeners.add(onMutation)
    await loadMarkdownDocumentSession(editor, beginMarkdownDocumentSession(editor, documentId, {
      setDirty: value => { dirty = value }, reportError: error => { reported.push(error) }, saveComments: save,
    }))
    const opened = readOpenedComments(editor)
    if (!opened) throw new Error('正文打开后没有登记评论')
    const { controller } = opened
    await settle()

    /** 列表每次更新时的样子。界面一帧里只看得到最后一次，这里逐次都查，比界面更严。 */
    const history: (readonly DocumentCommentThread[])[] = []
    const stop = watch(controller.threads, value => { history.push(value) }, { flush: 'sync' })
    const close = async () => {
      stop()
      // 哪个用例里都不能有一刻同一条列出两次。
      for (const threads of history) expect(new Set(threads.map(thread => thread.id)).size).toBe(threads.length)
      listeners.delete(onMutation)
      await closeMarkdownDocumentSession(editor, documentId)
      editor.destroy()
    }
    cleanups.push(close)
    const indexOf = (id: string) => {
      let found = -1
      editor.state.doc.forEach((root, _position, index) => { if (root.attrs.id === id) found = index })
      return found
    }
    return {
      editor, opened, controller, save, history, close, reported,
      list: () => controller.threads.value.map(thread => [thread.id, thread.anchor]),
      find: (id: string) => controller.threads.value.find(thread => thread.id === id),
      blocks: () => editor.state.doc.content.content.map(root => root.attrs.id),
      isDirty: () => dirty,
      removeBlock(id: string) {
        const index = indexOf(id)
        const from = editor.state.doc.content.content.slice(0, index).reduce((size, root) => size + root.nodeSize, 0)
        editor.view.dispatch(closeHistory(editor.state.tr).delete(from, from + editor.state.doc.child(index).nodeSize))
      },
      type(text: string) {
        editor.view.dispatch(closeHistory(editor.state.tr).insertText(text, editor.state.doc.content.size - 2))
      },
      /** 列表更新了这么多次，这几条一次都没有少、也没有重。 */
      expectNeverMissing(...ids: string[]) {
        for (const threads of history) {
          expect(threads.map(thread => thread.id).sort()).toEqual([...ids].sort())
        }
      },
    }
  }

  return {
    host, documentId, publisher, world, store, write, openDocument,
    async dispose(): Promise<void> {
      for (const cleanup of cleanups.splice(0)) await cleanup()
      await settle()
      clearWorkspaceMutationPublisherForTesting()
      listeners.clear()
      host.dispose()
    },
  }
}

export type CommentSessionHost = ReturnType<typeof createCommentSessionHost>

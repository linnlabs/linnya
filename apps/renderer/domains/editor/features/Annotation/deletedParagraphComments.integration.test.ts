// @vitest-environment jsdom
import { Editor } from '@tiptap/core'
import { closeHistory } from '@tiptap/pm/history'
import { TextSelection } from '@tiptap/pm/state'
import { createPinia, setActivePinia } from 'pinia'
import { watch } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  captureDocumentCommentQuote,
  type DocumentCommentAuthor,
  type DocumentCommentCommand,
  type DocumentCommentThread,
  type WorkspaceMutationEvent,
} from '@app/schemas'
import { createBackendRendererRequestRegistry } from 'src/app-hosts/linnya/adapters/backend-renderer-requests'
import { registerDocumentCommentRequests } from 'src/app-hosts/linnya/adapters/backend-renderer-requests/orchestration/registerDocumentCommentRequests'
import {
  AGENT, CLI, createCommentTestHost, USER, type CommentTestHost,
} from 'src/app-hosts/linnya/adapters/document-comments/__tests__/commentTestHost'
import { createWorkspaceDocumentCommentOperations } from 'src/app-hosts/linnya/adapters/document-comments/createWorkspaceDocumentCommentOperations'
import { createWorkspaceDocumentHistoryOperations } from 'src/app-hosts/linnya/adapters/document-history/createWorkspaceDocumentHistoryOperations'
import { extractMarkdownBlocks, previewMarkdownBlockExtraction } from 'src/app-hosts/linnya/application/markdown-block-extraction'
import { createMarkdownDocumentStore } from 'src/app-hosts/linnya/application/markdown-image-assets'
import { registerMarkdownDocumentHandlers } from 'src/electron-main/ipc/handlers/workspace/documents/markdown_document/document-ipc'
import {
  clearWorkspaceMutationPublisherForTesting,
  installWorkspaceMutationPublisher,
} from 'src/features/workspace/orchestration/workspaceMutationPublisherRegistry'
import { EditFileTool } from 'src/tools/workspace/edit_file/EditFileTool'

vi.hoisted(() => {
  Object.defineProperty(window, 'electronAPI', { configurable: true, value: {} })
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => null })
})
vi.mock('../../../../shared/services/markdownService', () => ({
  parseMarkdown: vi.fn(), parseMarkdownToBlocksByStreaming: vi.fn(),
}))
vi.mock('../../services/markdownRuntime/parser', async () => {
  const { parseMarkdownToBlocksInNode } = await import('src/domains/markdown/features/normalization')
  return { parseMarkdownToBlockEvents: parseMarkdownToBlocksInNode }
})

import { getAllExtensions } from '../../core/extensionRegistry'
import { INTERNAL_SLICE_MIME } from '../../extensions/clipboard/definitions/internalClipboard'
import { handleInternalSlicePaste } from '../../extensions/clipboard/orchestration/handleInternalSlicePaste'
import {
  beginMarkdownDocumentSession, closeMarkdownDocumentSession, loadMarkdownDocumentSession,
  refreshMarkdownDocumentSession, saveMarkdownDocumentSession,
} from '../document-session'
import { useRevisionStore } from '../Revision/runtime'
import { readOpenedComments } from './orchestration/editorDocumentComments'

/**
 * 段落没了以后的评论：真实编辑器、文档会话接真实后端（数据库、转存与取回、命令行和 Agent 的写入），
 * 中间只把进程间通信换成同一进程里的异步调用。
 */

const TEXT = ['先做访谈，再定提纲。', '预算待定，九月验收。', '结论。']
const locator = 'workspace:/方案.md'

let host: CommentTestHost
let documentId: string
let requests: string[]
/** 拦住某一类请求，模拟回得慢；放行前后端照常处理。 */
let hold: { readonly channel: string; readonly until: Promise<void> } | null
let saveFails: boolean
const listeners = new Set<(event: WorkspaceMutationEvent) => void>()
const cleanups: Array<() => void | Promise<void>> = []

const store = () => createMarkdownDocumentStore(host.db())
const publisher = { publish: (event: WorkspaceMutationEvent) => {
  setTimeout(() => { for (const listener of [...listeners]) listener(event) }, 0)
} }
/** 命令行、Agent 或另一个入口写评论，和应用里一样会通知界面。 */
async function write(command: DocumentCommentCommand, author: DocumentCommentAuthor = USER): Promise<void> {
  const result = await createWorkspaceDocumentCommentOperations({ databaseService: host.databaseService(), publisher })
    .apply(documentId, command, author)
  if (!result.success) throw new Error(result.code)
  // 时间相同时分不出先后，让每条的时间都不同。
  await new Promise<void>(resolve => { setTimeout(resolve, 2) })
}
const asCli = (command: DocumentCommentCommand) => write(command, CLI)
const agentEdit = (old_string: string, new_string: string) => new EditFileTool().run({ locator, old_string, new_string }, {
  databaseService: host.databaseService(), workspaceService: host.workspace(),
  workspaceProjectId: host.projectId, conversationId: 'conversation',
})
const comment = (commentId: string, block: number, words: string | null = null) => {
  const start = words ? TEXT[block].indexOf(words) : 0
  return write({
    type: 'create', commentId, part: `p${block}`, body: `评论 ${commentId}`,
    quote: words ? captureDocumentCommentQuote(() => TEXT[block], { start, end: { block: 0, offset: start + words.length } }) : null,
  })
}

/** 等所有在途的请求、通知和随后的刷新走完。 */
const settle = async () => {
  for (let round = 0; round < 12; round += 1) await new Promise<void>(resolve => { setTimeout(resolve, 0) })
}

function connect(): void {
  const registry = createBackendRendererRequestRegistry()
  const databaseService = host.databaseService()
  installWorkspaceMutationPublisher(publisher.publish)
  registerMarkdownDocumentHandlers({ getServices: () => ({ databaseService }) }, registry)
  registerDocumentCommentRequests(databaseService, registry, publisher)
  const call = (channel: string) => async (request: unknown) => {
    requests.push(channel)
    const response = await registry.invoke(channel, [structuredClone(request)])
    if (hold?.channel === channel) await hold.until
    return structuredClone(response)
  }
  Object.defineProperty(window, 'electronAPI', { configurable: true, value: {
    ...Object.fromEntries([
      'workspace:read-document', 'workspace:commit-markdown-revision', 'document-comments:list', 'document-comments:apply',
    ].map(channel => [channel, call(channel)])),
    onWorkspaceMutation: (listener: (event: WorkspaceMutationEvent) => void) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  } })
}

/** 打开文档，和应用里一样接上保存队列与正文更新通知。 */
async function openDocument() {
  setActivePinia(createPinia())
  const editor = new Editor({ extensions: getAllExtensions({ findReplaceStore: null }) })
  await new Promise<void>(resolve => { editor.on('create', () => resolve()) })
  let dirty = false
  let queue: Promise<unknown> = Promise.resolve()
  editor.on('update', ({ transaction }) => { if (!transaction.getMeta('internal')) dirty = true })
  const save = (): Promise<boolean> => {
    const run = queue.then(async () => {
      if (!dirty) return true
      if (saveFails) return false
      await saveMarkdownDocumentSession(editor, documentId)
      return true
    })
    queue = run.catch(() => undefined)
    return run
  }
  const reported: unknown[] = []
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

/** 后端现在的样子：重新打开文档会看到的。 */
const storedStates = async () => (await host.list(documentId)).map(thread => [thread.id, thread.anchor, thread.replies.map(reply => reply.body)])

beforeEach(() => {
  requests = []
  hold = null
  saveFails = false
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  host = createCommentTestHost()
  connect()
  documentId = host.workspace().createDocument(host.projectId, '方案.md', null, 'document')
  store().createDocument(documentId, { type: 'doc', content: TEXT.map((text, index) => ({
    type: 'rootBlock', attrs: { id: `p${index}` },
    content: [{ type: 'baseBlock', attrs: { id: `i${index}` }, content: [{ type: 'text', text }] }],
  })) })
})

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
  await settle()
  clearWorkspaceMutationPublisherForTesting()
  listeners.clear()
  host.dispose()
  vi.restoreAllMocks()
})

describe('段落没了，评论马上变成“内容已删除”', () => {
  it.each([
    ['一直没保存', async () => undefined, async () => undefined],
    ['删除之后、撤销之前保存', async (save: () => Promise<boolean>) => { await save(); await settle() }, async () => undefined],
    ['撤销时删除那次保存还没回来', async (save: () => Promise<boolean>) => { void save() }, async () => { await settle() }],
    ['每一步之后都保存', async (save: () => Promise<boolean>) => { await save(); await settle() }, async (save: () => Promise<boolean>) => { await save(); await settle() }],
  ])('删段落、撤销、重做反复几次：%s', async (_name, afterDelete, afterUndo) => {
    await comment('whole', 1)
    await comment('words', 1, '九月')
    await comment('other', 2)
    await write({ type: 'reply', threadId: 'words', commentId: 'r1', body: '改到十月' }, AGENT)
    const page = await openDocument()
    const original = page.controller.threads.value
    const [whole, words] = original

    page.removeBlock('p1')
    for (let round = 0; round < 3; round += 1) {
      expect(page.list()).toEqual([['other', 'current'], ['whole', 'deleted'], ['words', 'deleted']])
      // 当时的名称、原文和回复都在。
      expect(page.find('whole')).toEqual({ ...whole, anchor: 'deleted' })
      expect(page.find('words')).toEqual({ ...words, anchor: 'deleted' })
      expect(await page.controller.reveal('whole')).toBe(false)
      await afterDelete(page.save)
      expect(page.list()).toEqual([['other', 'current'], ['whole', 'deleted'], ['words', 'deleted']])
      expect(page.editor.commands.undo()).toBe(true)
      expect(page.controller.threads.value).toEqual(original)
      await afterUndo(page.save)
      expect(page.controller.threads.value).toEqual(original)
      expect(page.editor.commands.redo()).toBe(true)
    }
    page.expectNeverMissing('whole', 'words', 'other')

    await page.save()
    await settle()
    expect(page.list()).toEqual([['other', 'current'], ['whole', 'deleted'], ['words', 'deleted']])
    expect(await storedStates()).toEqual([['other', 'current', []], ['whole', 'deleted', []], ['words', 'deleted', ['改到十月']]])
    expect(page.reported).toEqual([])
  })

  it('保存以后显示的原文不变，哪怕删之前刚改过这一段、还没保存', async () => {
    await comment('whole', 1)
    const page = await openDocument()
    page.editor.view.dispatch(page.editor.state.tr.insertText('今年', page.editor.state.doc.child(0).nodeSize + 2))
    page.removeBlock('p1')
    const shown = page.find('whole')
    expect(shown?.target.excerpt).toBe(`今年${TEXT[1]}`)
    await page.save()
    await asCli({ type: 'reply', threadId: 'whole', commentId: 'r', body: '收到' })
    await settle()
    expect(page.find('whole')).toMatchObject({ target: shown?.target, replies: [{ body: '收到' }] })
  })

  it('接受 Agent 的删除、拒绝 Agent 新增的段落', async () => {
    await agentEdit('结论。', '结论。\n\n新增一段风险。')
    await agentEdit('预算待定，九月验收。\n\n', '')
    await comment('budget', 1)
    const added = store().getDocument(documentId).content.map(root => String(root.attrs?.id)).find(id => !/^p\d$/.test(id))
    if (!added) throw new Error('没有新增段落')
    await write({ type: 'create', commentId: 'risk', part: added, quote: null, body: '风险有依据吗' })
    const page = await openDocument()
    expect(page.list()).toEqual([['budget', 'current'], ['risk', 'current']])

    await useRevisionStore(page.editor).acceptAllRevisions('p1')
    expect(page.list()).toEqual([['risk', 'current'], ['budget', 'deleted']])
    await useRevisionStore(page.editor).rejectAllRevisions(added)
    await settle()
    expect(page.list()).toEqual([['budget', 'deleted'], ['risk', 'deleted']])
    expect(page.find('risk')?.target.excerpt).toBe('新增一段风险。')
    page.expectNeverMissing('budget', 'risk')
    expect((await storedStates()).map(([id]) => id)).toEqual(['budget', 'risk'])
  })

  it('别处恢复到没有这一段的旧版本，再恢复回来', async () => {
    const versions = () => store().getLatestVersion(documentId)!
    const keep = () => {
      const { id } = versions()
      host.db().prepare('UPDATE document_versions SET created_at = created_at - 3600000').run()
      return id
    }
    const restore = async (versionId: string) => {
      const result = await createWorkspaceDocumentHistoryOperations(host.databaseService())
        .restore({ documentId, versionId, expectedCurrentVersionId: versions().id })
      expect(result.success).toBe(true)
      await settle()
    }
    const page = await openDocument()
    page.removeBlock('p1')
    await page.save()
    const without = keep()
    page.editor.commands.undo()
    await page.save()
    await page.controller.create({ part: 'p1', quote: null, body: '预算谁定' })
    await settle()
    const withParagraph = keep()
    const id = page.controller.threads.value[0].id
    page.history.length = 0

    await restore(without)
    expect(page.blocks()).toEqual(['p0', 'p2'])
    expect(page.list()).toEqual([[id, 'deleted']])
    await page.controller.reply(id, '恢复之间写的')
    await restore(withParagraph)
    expect(page.blocks()).toEqual(['p0', 'p1', 'p2'])
    expect(page.controller.threads.value).toMatchObject([{ id, anchor: 'current', replies: [{ body: '恢复之间写的' }] }])
    page.expectNeverMissing(id)
  })
})

describe('“内容已删除”的评论照样能处理', () => {
  it('还没保存就回复、修改、标为已解决：先存好正文再写，撤销后都还在，保存也不清掉撤销', async () => {
    await comment('a', 1, '九月')
    await comment('b', 1)
    await comment('c', 2)
    const page = await openDocument()
    page.removeBlock('p1')
    expect(await page.controller.reply('a', '改到十月')).toEqual({ ok: true })
    expect(page.find('a')).toMatchObject({ anchor: 'deleted', replies: [{ author: { kind: 'user' }, body: '改到十月' }] })
    expect(page.isDirty()).toBe(false)
    const replyId = page.find('a')!.replies[0].id
    expect(await page.controller.edit(replyId, '改到十一月')).toEqual({ ok: true })
    expect(await page.controller.edit('b', '预算改为五十万')).toEqual({ ok: true })
    expect(await page.controller.setResolved(['b', 'c'], true)).toEqual({ ok: true })
    await settle()
    expect(await storedStates()).toEqual([['c', 'current', []], ['a', 'deleted', ['改到十一月']], ['b', 'deleted', []]])

    page.editor.commands.undo()
    const returned = () => page.controller.threads.value.map(thread => [thread.id, thread.anchor, thread.body, thread.resolvedAt !== null, thread.replies.map(reply => reply.body)])
    const expected = [
      ['b', 'current', '预算改为五十万', true, []], ['a', 'current', '评论 a', false, ['改到十一月']], ['c', 'current', '评论 c', true, []],
    ]
    expect(returned()).toEqual(expected)
    await page.save()
    await settle()
    expect(returned()).toEqual(expected)
    expect(await storedStates()).toEqual([['b', 'current', []], ['a', 'current', ['改到十一月']], ['c', 'current', []]])
    expect(page.editor.commands.redo()).toBe(true)
    expect(page.list()).toEqual([['c', 'current'], ['a', 'deleted'], ['b', 'deleted']])
    expect(await page.controller.setResolved(['b'], false)).toEqual({ ok: true })
    expect(page.find('b')?.resolvedAt).toBeNull()
    expect(page.reported).toEqual([])
  })

  it('删除后撤回；删掉以后段落撤销回来也不复活，这时撤回放回正文', async () => {
    await comment('a', 1)
    await comment('b', 1)
    await write({ type: 'reply', threadId: 'b', commentId: 'r', body: '收到' })
    const page = await openDocument()
    page.removeBlock('p1')
    expect(await page.controller.remove('a')).toEqual({ ok: true })
    expect(await page.controller.remove('r')).toEqual({ ok: true })
    expect(page.list()).toEqual([['b', 'deleted']])
    expect(page.find('b')?.replies).toEqual([])
    expect(await page.controller.restore('r')).toEqual({ ok: true })
    expect(page.list()).toEqual([['b', 'deleted']])
    expect(page.find('b')?.replies.map(reply => reply.body)).toEqual(['收到'])
    expect(await page.controller.remove('r')).toEqual({ ok: true })
    expect(await page.controller.restore('a')).toEqual({ ok: true })
    expect(page.list()).toEqual([['a', 'deleted'], ['b', 'deleted']])

    expect(await page.controller.remove('a')).toEqual({ ok: true })
    page.editor.commands.undo()
    expect(page.list()).toEqual([['b', 'current']])
    expect(await page.controller.restore('a')).toEqual({ ok: true })
    expect(await page.controller.restore('r')).toEqual({ ok: true })
    expect(page.find('b')?.replies.map(reply => reply.body)).toEqual(['收到'])
    await page.save()
    await settle()
    expect((await storedStates()).sort()).toEqual([['a', 'current', []], ['b', 'current', ['收到']]])
    expect(await page.controller.restore('a')).toEqual({ ok: false, code: 'comment_not_found' })
  })

  it('剪走以后在列表里回复一条、删掉一条，再粘贴回来就是处理以后的样子', async () => {
    await comment('a', 1)
    await comment('b', 1)
    const page = await openDocument()
    const { editor } = page
    const from = editor.state.doc.child(0).nodeSize
    const clipboard = JSON.stringify({ version: 1, slice: editor.state.doc.slice(from, from + editor.state.doc.child(1).nodeSize).toJSON() })
    page.removeBlock('p1')
    await page.controller.reply('a', '搬到最后')
    await page.controller.remove('b')
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.atEnd(editor.state.doc)))
    const event = new Event('paste')
    Object.assign(event, { clipboardData: { getData: (type: string) => type === INTERNAL_SLICE_MIME ? clipboard : '' } })
    expect(handleInternalSlicePaste(editor.view, event as ClipboardEvent)).toBe(true)
    expect(page.controller.threads.value).toMatchObject([{ id: 'a', anchor: 'current', replies: [{ body: '搬到最后' }] }])
    await page.save()
    await settle()
    expect(await storedStates()).toEqual([['a', 'current', ['搬到最后']]])
  })

  it('保存失败时不写，文字交还给输入框；等保存的时候撤销了删除，就写到正文里那一条上', async () => {
    await comment('a', 1)
    const page = await openDocument()
    page.removeBlock('p1')
    saveFails = true
    expect(await page.controller.reply('a', '没存成')).toEqual({ ok: false, code: 'comment_failed' })
    expect(requests).not.toContain('document-comments:apply')
    saveFails = false
    const replying = page.controller.reply('a', '撤销时正在发')
    page.editor.commands.undo()
    expect(await replying).toEqual({ ok: true })
    expect(page.controller.threads.value).toMatchObject([{ id: 'a', anchor: 'current', replies: [{ body: '撤销时正在发' }] }])
    await page.save()
    await settle()
    expect(await storedStates()).toEqual([['a', 'current', ['撤销时正在发']]])
  })

  it('评论表已经写好、结果还没回来时撤销，正文里那条也有这句回复，只有一句', async () => {
    await comment('a', 1)
    const page = await openDocument()
    page.removeBlock('p1')
    await page.save()
    let release = () => {}
    hold = { channel: 'document-comments:apply', until: new Promise(resolve => { release = resolve }) }
    const replying = page.controller.reply('a', '收到')
    await settle()
    page.editor.commands.undo()
    release()
    expect(await replying).toEqual({ ok: true })
    await page.save()
    await settle()
    expect(page.controller.threads.value).toMatchObject([{ id: 'a', anchor: 'current' }])
    expect(page.controller.threads.value[0].replies.map(reply => reply.body)).toEqual(['收到'])
    expect(await storedStates()).toEqual([['a', 'current', ['收到']]])
  })
})

describe('别处的改动', () => {
  it('打开以前就没了段落的也列出来；命令行回复、删除后跟着更新，撤销带回来的是最新的样子', async () => {
    await asCli({ type: 'create', commentId: 'old', part: 'p0', quote: null, body: '开头太长' })
    const before = await openDocument()
    before.removeBlock('p0')
    await before.save()
    await before.close()

    await asCli({ type: 'create', commentId: 'cli', part: 'p1', quote: null, body: '缺依据' })
    await comment('mine', 1)
    const page = await openDocument()
    expect(page.list()).toEqual([['cli', 'current'], ['mine', 'current'], ['old', 'deleted']])
    page.removeBlock('p1')
    await page.save()
    await asCli({ type: 'reply', threadId: 'mine', commentId: 'r', body: '依据在附录' })
    await asCli({ type: 'delete', commentId: 'cli' })
    await settle()
    expect(page.list()).toEqual([['old', 'deleted'], ['mine', 'deleted']])
    expect(page.find('mine')?.replies.map(reply => reply.body)).toEqual(['依据在附录'])
    page.editor.commands.undo()
    expect(page.list()).toEqual([['mine', 'current'], ['old', 'deleted']])
    expect(page.find('mine')?.replies.map(reply => reply.body)).toEqual(['依据在附录'])
    await asCli({ type: 'delete', commentId: 'old' })
    await settle()
    expect(page.list()).toEqual([['mine', 'current']])
  })

  it('Agent 往刚删掉、还没保存的段落上写了评论，保存以后也列出来', async () => {
    const page = await openDocument()
    page.removeBlock('p1')
    await write({ type: 'create', commentId: 'late', part: 'p1', quote: null, body: '预算偏高' }, AGENT)
    await settle()
    expect(page.list()).toEqual([])
    await page.save()
    await settle()
    expect(page.list()).toEqual([['late', 'deleted']])
  })

  it('刚写完还没存过的评论，段落没了、别处又有改动时也不丢，撤销照样回来', async () => {
    const page = await openDocument()
    saveFails = true
    await page.controller.create({ part: 'p1', quote: null, body: '还没存过' })
    const { id } = page.controller.threads.value[0]
    page.removeBlock('p1')
    await write({ type: 'create', commentId: 'agent', part: 'p0', quote: null, body: '别处的' }, AGENT)
    await settle()
    expect(page.list()).toEqual([['agent', 'current'], [id, 'deleted']])
    page.editor.commands.undo()
    expect(page.list()).toEqual([['agent', 'current'], [id, 'current']])
  })

  it('抽成新笔记的段落，评论跟着去新笔记，原文的列表里不留', async () => {
    await comment('a', 1)
    await comment('b', 2)
    const page = await openDocument()
    const workspace = host.workspace()
    const request = { projectId: host.projectId, documentId, blockId: 'p1' }
    const preview = previewMarkdownBlockExtraction(host.db(), request)
    if (preview.status !== 'ready') throw new Error(preview.status)
    const result = extractMarkdownBlocks(host.db(), {
      ...request, name: '预算', parentFolderId: null, keep: 'nothing',
      expectedVersionNumber: preview.expectedVersionNumber, expectedPending: [],
    }, {
      publisher,
      workspace: {
        listFolderIds: () => [],
        createAvailableSiblingName: params => workspace.createAvailableSiblingName(params),
        createMarkdownNode: params => workspace.createDocument(params.projectId, params.name, params.parentId, 'document'),
      },
    })
    expect(result.status).toBe('extracted')
    await settle()
    expect(page.blocks()).toEqual(['p0', 'p2'])
    expect(page.list()).toEqual([['b', 'current']])
  })

  it('换到别的文档以后才回来的结果不写进去', async () => {
    await comment('a', 1)
    const page = await openDocument()
    page.removeBlock('p1')
    await page.save()
    let release = () => {}
    hold = { channel: 'document-comments:list', until: new Promise(resolve => { release = resolve }) }
    await asCli({ type: 'reply', threadId: 'a', commentId: 'r', body: '晚到' })
    await settle()
    await closeMarkdownDocumentSession(page.editor, documentId)
    const loaded = page.controller.threads.value
    page.history.length = 0
    release()
    await settle()
    expect(page.controller.threads.value).toBe(loaded)
    expect(page.history).toEqual([])
    expect(await page.controller.reply('a', '写错地方')).toEqual({ ok: false, code: 'document_not_found' })
  })

  it('只是打字引起的自动保存不读评论，有“内容已删除”的也一样', async () => {
    await comment('a', 1)
    await comment('b', 2, '结论')
    const page = await openDocument()
    page.removeBlock('p1')
    await page.save()
    await settle()
    requests = []
    for (const text of ['第一次', '第二次', '第三次']) {
      page.type(text)
      expect(await page.save()).toBe(true)
      await settle()
    }
    expect(requests.filter(channel => channel === 'workspace:commit-markdown-revision')).toHaveLength(3)
    expect(requests.filter(channel => channel.startsWith('document-comments'))).toEqual([])
    expect(page.list()).toEqual([['b', 'current'], ['a', 'deleted']])
  })
})

it('写到一半时别处把这一段恢复没了，再恢复回来，写了的字还在', async () => {
  const page = await openDocument()
  page.opened.startDraft({ blockId: 'p1' })
  page.opened.writeDraft('写到一半')
  const { content } = store().getDocument(documentId)
  store().updateDocument(documentId, { type: 'doc', content: content.filter(root => root.attrs?.id !== 'p1') })
  await refreshMarkdownDocumentSession(page.editor, documentId)
  expect(page.opened.draft.value).toBeNull()
  store().updateDocument(documentId, { type: 'doc', content })
  await refreshMarkdownDocumentSession(page.editor, documentId)
  expect(page.opened.draft.value).toMatchObject({ blockId: 'p1', body: '写到一半' })
})

it('同一段的甲被删掉以后，审阅又加了乙，用户撤销打字：乙还在，甲不复活', async () => {
  await comment('甲', 1)
  const page = await openDocument()
  page.type('补一句')
  await page.controller.remove('甲')
  await settle()
  await write({ type: 'create', commentId: '乙', part: 'p1', quote: null, body: '审阅加的' }, AGENT)
  await settle()
  expect(page.list()).toEqual([['乙', 'current']])
  expect(page.editor.commands.undo()).toBe(true)
  expect(page.editor.state.doc.child(2).textContent).toBe(TEXT[2])
  expect(page.list()).toEqual([['乙', 'current']])
  await page.save()
  await settle()
  expect((await storedStates()).map(([id]) => id)).toEqual(['乙'])
})

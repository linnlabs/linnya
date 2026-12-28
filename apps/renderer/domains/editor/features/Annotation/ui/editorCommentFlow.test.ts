// @vitest-environment jsdom
import { Editor } from '@tiptap/vue-3'
import type { JSONContent } from '@tiptap/core'
import { createPinia, setActivePinia } from 'pinia'
import { computed, createApp, defineComponent, h, nextTick, provide, shallowRef } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createMarkdownAnnotation, DOCUMENT_COMMENT_BODY_MAX_LENGTH, type MarkdownAnnotation, type MarkdownRevisionSnapshot,
} from '@app/schemas'

vi.hoisted(() => {
  Object.defineProperty(window, 'electronAPI', { configurable: true, writable: true, value: {} })
  // jsdom 没有排版，光标滚进视野、卡片滚到那一条时问到的位置都是空的。
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => null })
  Object.defineProperty(Range.prototype, 'getClientRects', { configurable: true, value: () => [] })
  Object.defineProperty(Range.prototype, 'getBoundingClientRect', { configurable: true, value: () => new DOMRect() })
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: () => undefined })
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', { configurable: true, value: () => null })
})
const mocks = vi.hoisted(() => ({ read: vi.fn(), save: vi.fn(async () => true) }))
vi.mock('@/shared/ipc/workspaceGateway', () => ({ workspaceGateway: { 'read-document': mocks.read } }))
vi.mock('../../../../../shared/services/markdownService', () => ({
  parseMarkdown: vi.fn(), parseMarkdownToBlocksByStreaming: vi.fn(),
}))

import { COMMENT_AGENT_DIRECTORY_KEY, useCommentsViewStore, type CommentDisplayMode } from '@/domains/comments'
import { getAllExtensions } from '../../../core/extensionRegistry'
import { ROOT_BLOCK_DOM_CLASSES } from '../../../shared/rootBlockDomContract'
import {
  beginMarkdownDocumentSession, loadMarkdownDocumentSession, settleMarkdownCommentDraft, syncMarkdownDocumentSession,
} from '../../document-session'
import { EDITOR_COMMENTS_KEY, type EditorComments } from '../definitions/editorComments'
import { readAnnotationsFromDocument } from '../functions/annotationDocumentState'
import { readOpenedComments } from '../orchestration/editorDocumentComments'
import AnnotationHandle from './AnnotationHandle.vue'
import EditorCommentSurface from './EditorCommentSurface.vue'
import { useEditorComments } from './useEditorComments'

/**
 * 正文旁的评论：真实的正文、文档会话、评论组件和显示状态一起跑，只把浏览器排版换成可控的数字。
 */

const PLAN = ['预算总额为五十万元，由市政承担。', '北段先行施工，南段随后。', '验收定在九月。']
const CONTENT_RIGHT = 700
const WIDE = 1400
const NARROW = 800

let paneWidth = WIDE
const resizes = new Set<() => void>()
const cleanups: Array<() => void> = []

function comment(id: string, text: string | null, block: number, change: Partial<MarkdownAnnotation> = {}): MarkdownAnnotation {
  const start = text ? PLAN[block].indexOf(text) : 0
  return {
    ...createMarkdownAnnotation({ id, content: `评论 ${id}`, author: 'User', timestamp: '2026-12-01T00:00:00Z', meta: { source: 'manual' } }),
    ...(text ? { quote: { start, text, before: PLAN[block].slice(0, start), after: PLAN[block].slice(start + text.length) } } : {}),
    ...change,
  }
}

const documentOf = (annotations: Record<number, MarkdownAnnotation[]>): JSONContent => ({
  type: 'doc',
  content: PLAN.map((text, index) => ({
    type: 'rootBlock',
    attrs: { id: `b${index}`, annotations: annotations[index] ?? [] },
    content: [{ type: 'baseBlock', attrs: { id: `i${index}`, blockType: 'base' }, content: [{ type: 'text', text }] }],
  })),
})

const settle = async () => {
  await new Promise(resolve => { setTimeout(resolve, 0) })
  await new Promise(resolve => { requestAnimationFrame(resolve) })
  await nextTick()
}

/** 打开一篇有评论的文档，正文旁挂上段落图标和评论列。 */
async function openDocument(annotations: Record<number, MarkdownAnnotation[]>) {
  let saved: MarkdownRevisionSnapshot = { content: documentOf(annotations), pendingRevisions: [], versionNumber: 1 }
  const pinia = createPinia()
  setActivePinia(pinia)

  const shell = document.createElement('div')
  shell.className = 'editor-shell'
  Object.defineProperty(shell, 'clientWidth', { get: () => paneWidth })
  shell.innerHTML = '<style>.root-block-outer { padding-top: 10px }</style><div class="scroll-content-wrapper"><div class="host"></div><div class="annotation-layer"></div></div><div class="chrome"></div>'
  document.body.append(shell)
  const editor = new Editor({ element: shell.querySelector('.host')!, extensions: getAllExtensions({ findReplaceStore: null }) })
  await new Promise<void>(resolve => { editor.on('create', () => resolve()) })
  const open = async (documentId: string) => {
    mocks.read.mockResolvedValueOnce({ success: true, data: saved })
    await loadMarkdownDocumentSession(editor, beginMarkdownDocumentSession(editor, documentId, {
      setDirty: vi.fn(), reportError: vi.fn(), saveComments: mocks.save,
    }))
    await settle()
  }

  let comments!: EditorComments
  const app = createApp(defineComponent(() => {
    comments = useEditorComments(shallowRef(editor))
    provide(EDITOR_COMMENTS_KEY, comments)
    return () => [
      ...PLAN.map((_, index) => h(AnnotationHandle, { key: index, blockId: `b${index}`, class: `handle-b${index}` })),
      h(EditorCommentSurface, { editor }),
    ]
  }))
  app.use(pinia)
  app.provide(COMMENT_AGENT_DIRECTORY_KEY, computed(() => ({
    choices: [{ agentId: 'default', name: 'Linnya Agent', isDefault: true }, { agentId: 'review', name: '审阅', isDefault: false }],
    modelForAgent: () => ({ modelId: 'model-1', reasoningEffort: null }),
    modelMissingText: '暂无可用模型',
    nameAgent: (agentId: string) => agentId,
  })))
  app.mount(shell.querySelector('.chrome')!)
  cleanups.push(() => { app.unmount(); editor.destroy(); shell.remove() })
  await open('doc')

  const find = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)
  return {
    editor,
    comments,
    open,
    view: useCommentsViewStore(),
    find,
    controller: () => readOpenedComments(editor)!.controller,
    column: () => find('.editor-comment-column'),
    popover: () => find('.editor-comment-popover'),
    handle: (block: number) => find(`.handle-b${block}`)!,
    group: (block: number) => find(`.editor-comment-column__group[data-block-id="b${block}"]`),
    composer: () => find<HTMLTextAreaElement>('[data-comment-draft] textarea'),
    /** 一组里从上到下每一行是什么；正在写的那条记作“输入框”。 */
    rows: (root: HTMLElement | null) => [...root?.querySelectorAll('.comment-group__row-text, .comment-thread.is-open, [data-comment-draft]') ?? []]
      .map(row => row.matches('[data-comment-draft]') ? '输入框' : row.matches('.is-open') ? `打开：${row.querySelector('.comment-thread__body')?.textContent}` : row.textContent),
    contents: () => readAnnotationsFromDocument(editor.state.doc).map(({ blockId, content }) => [blockId, content]),
    async click(target: Element) {
      target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
      await settle()
    },
    /** 点正文里某条评论的标记。 */
    async clickMark(id: string) {
      find(`.annotation-mark[data-annotation-id="${id}"]`)!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
      await settle()
    },
    async write(body: string) {
      const textarea = find<HTMLTextAreaElement>('[data-comment-draft] textarea')!
      textarea.value = body
      textarea.dispatchEvent(new Event('input', { bubbles: true }))
      await settle()
    },
    async press(key: string) {
      find('[data-comment-draft] textarea')!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
      await settle()
    },
    async display(mode: CommentDisplayMode) {
      useCommentsViewStore().setDisplay(mode)
      await settle()
    },
    async resize(width: number) {
      paneWidth = width
      for (const notify of [...resizes]) notify()
      await settle()
    },
    /** 别处（Agent、命令行）写完评论后，打开着的文档重新读一次。 */
    async remote(next: Record<number, MarkdownAnnotation[]>) {
      saved = { ...saved, content: documentOf(next), versionNumber: saved.versionNumber + 1 }
      mocks.read.mockResolvedValueOnce({ success: true, data: saved })
      await syncMarkdownDocumentSession(editor, 'doc')
      await settle()
    },
  }
}

beforeEach(() => {
  paneWidth = WIDE
  vi.stubGlobal('ResizeObserver', class {
    private readonly targets = new Set<Element>()
    private readonly notify: () => void
    constructor(callback: ResizeObserverCallback) {
      this.notify = () => callback([...this.targets].map(target => Object.assign(Object.create(null), {
        target, contentRect: { width: paneWidth }, borderBoxSize: [{ blockSize: 60, inlineSize: 250 }],
      })), this)
      resizes.add(this.notify)
    }
    observe(target: Element) { this.targets.add(target) }
    unobserve(target: Element) { this.targets.delete(target) }
    disconnect() { this.targets.clear(); resizes.delete(this.notify) }
  })
  vi.stubGlobal('IntersectionObserver', class {
    observe() { return undefined }
    disconnect() { return undefined }
  })
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (this.classList.contains(ROOT_BLOCK_DOM_CLASSES.body)) return new DOMRect(0, 0, CONTENT_RIGHT, 40)
    const block = this.classList.contains(ROOT_BLOCK_DOM_CLASSES.outer) ? [...this.parentElement?.children ?? []].indexOf(this) : -1
    return new DOMRect(0, block < 0 ? 0 : 20 + block * 100, 0, 0)
  })
})

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  resizes.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const resolved = { state: 'resolved', resolvedAt: '2026-12-02T00:00:00Z' } as const

describe('排在正文右侧', () => {
  it('同一段的几条合成一组，按文字先后排；点标记在组里原地打开，点正文别处收起；已解决的不出现', async () => {
    const page = await openDocument({
      0: [comment('late', '市政', 0), comment('early', '预算总额', 0), comment('done', '五十万元', 0, resolved), comment('whole', null, 0)],
      1: [comment('only', '南段', 1)],
      2: [comment('closed', '九月', 2, resolved)],
    })
    expect(page.rows(page.group(0))).toEqual(['评论 whole', '评论 early', '评论 late'])
    expect(page.group(1)?.querySelector('.comment-thread--card')?.textContent).toContain('评论 only')
    expect(page.group(2)).toBeNull()

    await page.clickMark('early')
    expect(page.rows(page.group(0))).toEqual(['评论 whole', '打开：评论 early', '评论 late'])
    await page.clickMark('only')
    expect(page.rows(page.group(0))).toEqual(['评论 whole', '评论 early', '评论 late'])
    expect(page.rows(page.group(1))).toEqual(['打开：评论 only'])
    await page.click(page.editor.view.dom)
    expect(page.controller().activeThreadId.value).toBeNull()
  })

  it('写新评论：输入框按文字先后插在这一组里，回车写进正文并立即保存，Esc 取消', async () => {
    const page = await openDocument({ 0: [comment('early', '预算总额', 0), comment('late', '市政', 0)] })
    page.comments.startDraft({ blockId: 'b0', quote: comment('x', '五十万元', 0).quote })
    await settle()
    expect(page.rows(page.group(0))).toEqual(['评论 early', '输入框', '评论 late'])
    await page.write('去年是四十八万')
    await page.press('Enter')
    expect(page.rows(page.group(0))).toEqual(['评论 early', '去年是四十八万', '评论 late'])
    expect(mocks.save).toHaveBeenCalled()

    page.comments.startDraft({ blockId: 'b2' })
    await settle()
    await page.write('不写了')
    await page.press('Escape')
    expect(page.group(2)).toBeNull()
    expect(page.contents()).toHaveLength(3)
  })

  it('写到一半点外面：有内容就保存，空的不留；紧接着写另一条时前一条也不丢', async () => {
    const page = await openDocument({})
    page.comments.startDraft({ blockId: 'b0' })
    await settle()
    await page.write('点外面保存')
    await page.click(document.body)
    expect(page.contents()).toEqual([['b0', '点外面保存']])

    page.comments.startDraft({ blockId: 'b1' })
    await settle()
    await page.click(document.body)
    expect(page.contents()).toHaveLength(1)

    page.comments.startDraft({ blockId: 'b1' })
    await settle()
    await page.write('写到一半')
    page.comments.startDraft({ blockId: 'b2' })
    await settle()
    expect(page.contents()).toEqual([['b0', '点外面保存'], ['b1', '写到一半']])
    expect(page.rows(page.group(2))).toEqual(['输入框'])
  })

  it('写到一半用键盘切走：有内容的跟着离开时的保存写进正文，空的不留；存不下的留在输入框里，不能走', async () => {
    const page = await openDocument({})
    page.comments.startDraft({ blockId: 'b0' })
    await settle()
    await page.write('切走之前写的')
    mocks.save.mockClear()
    expect(settleMarkdownCommentDraft(page.editor)).toBe(true)
    expect(page.contents()).toEqual([['b0', '切走之前写的']])
    // 离开流程自己会保存。这里再要求一次，会排到文档关闭以后，找不到文档而报错。
    expect(mocks.save).not.toHaveBeenCalled()

    page.comments.startDraft({ blockId: 'b1' })
    await settle()
    expect(settleMarkdownCommentDraft(page.editor)).toBe(true)
    expect(page.contents()).toHaveLength(1)

    page.comments.startDraft({ blockId: 'b1' })
    await settle()
    const tooLong = '长'.repeat(DOCUMENT_COMMENT_BODY_MAX_LENGTH + 1)
    await page.write(tooLong)
    expect(settleMarkdownCommentDraft(page.editor)).toBe(false)
    await settle()
    expect(page.composer()?.value).toBe(tooLong)
    expect(page.comments.draft.value?.error).toBe('comment_failed')
    expect(page.contents()).toHaveLength(1)
  })

  it('正在写的时候 Agent 追加了评论和回复：新内容出现，写到一半的字还在', async () => {
    const first = comment('a', '预算总额', 0)
    const page = await openDocument({ 0: [first] })
    page.comments.startDraft({ blockId: 'b0', quote: comment('x', '五十万元', 0).quote })
    await settle()
    await page.write('写到一半')
    const reply = { id: 'r', content: '查过了', author: 'Linnya', createdAt: '2026-12-02T00:00:00Z', meta: { source: 'agent' } } as const
    await page.remote({ 0: [{ ...first, replies: [reply] }, comment('b', '市政', 0)] })
    expect(page.rows(page.group(0))).toEqual(['评论 a', '输入框', '评论 b'])
    expect(page.composer()?.value).toBe('写到一半')
    await page.press('Enter')
    expect(page.contents().map(([, content]) => content).sort()).toEqual(['写到一半', '评论 a', '评论 b'].sort())
  })

  it.each([
    ['修改', '.comment-thread__message--root textarea', { body: '写到一半', replies: [{ body: '查过了' }] }],
    ['回复', '.comment-thread__composer textarea', { body: '评论 a', replies: [{ body: '查过了' }, { body: '写到一半' }] }],
  ])('%s自己的评论到一半，别人先回复、又另写一条：字、焦点和光标都在，存下以后两边都有', async (kind, selector, expected) => {
    const first = comment('a', '预算总额', 0)
    const page = await openDocument({ 0: [first] })
    await page.clickMark('a')
    if (kind === '修改') {
      await page.click(page.group(0)!.querySelector('.comment-thread__tools--root [aria-haspopup="menu"]')!)
      await page.click([...document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent?.includes('修改'))!)
    }
    const readInput = () => page.group(0)!.querySelector<HTMLTextAreaElement>(selector)!
    const input = readInput()
    input.focus()
    input.value = '写到一半'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    input.setSelectionRange(2, 2)

    const reply = { id: 'r', content: '查过了', author: 'Linnya', createdAt: '2026-12-02T00:00:00Z', meta: { source: 'agent' } } as const
    const answered = { ...first, replies: [reply], updatedAt: reply.createdAt }
    // 只多了回复时，输入框还是原来那一个，正在组的字也不会断。
    await page.remote({ 0: [answered] })
    expect(readInput()).toBe(input)
    expect(page.group(0)?.textContent).toContain('查过了')
    await page.remote({ 0: [answered, comment('b', '市政', 0)] })
    expect(page.group(0)?.textContent).toContain('评论 b')
    expect(document.activeElement).toBe(readInput())
    expect([readInput().value, readInput().selectionStart]).toEqual(['写到一半', 2])

    readInput().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    await settle()
    expect(page.controller().threads.value.find(({ id }) => id === 'a')).toMatchObject(expected)
  })
})

describe('新评论里 @ 一个 Agent', () => {
  const start = vi.fn()
  beforeEach(() => {
    start.mockReset().mockImplementation(async ({ threadIds, agentId }) => ({
      success: true, runs: [{ threadId: threadIds[0], agentId, conversationId: 'conv', status: 'running' }],
    }))
    window.electronAPI = Object.assign(Object.create(null), {
      invoke: (channel: string, request: unknown) => (
        channel.endsWith(':start') ? start(request) : Promise.resolve({ success: true, runs: [] })
      ),
      onWorkspaceMutation: () => () => undefined,
    })
  })

  it('从名单里点一个，点在名单上不算离开输入框；写进正文、存好以后开始，卡片显示正在处理', async () => {
    const page = await openDocument({})
    page.comments.startDraft({ blockId: 'b0' })
    await settle()
    await page.write('核对预算 @')
    await page.click(document.querySelectorAll('.comment-agent-menu__portal [role="option"]')[1])
    expect(page.composer()?.value).toBe('核对预算 @审阅 ')

    let saved!: (ok: boolean) => void
    mocks.save.mockReturnValueOnce(new Promise(resolve => { saved = resolve }))
    await page.press('Enter')
    expect(page.contents()).toEqual([['b0', '核对预算 @审阅']])
    expect(start).not.toHaveBeenCalled()
    saved(true)
    await settle()
    const [thread] = page.controller().threads.value
    expect(start).toHaveBeenCalledExactlyOnceWith({
      documentId: 'doc', threadIds: [thread.id], agentId: 'review', modelId: 'model-1', reasoningEffort: null, message: null,
    })
    expect(page.group(0)?.textContent).toContain('正在处理')
  })

  it('没存上时不开始，评论还在；重试时再存一次，存上了才交出去', async () => {
    const page = await openDocument({})
    page.comments.startDraft({ blockId: 'b0' })
    await settle()
    await page.write('@审阅 核对预算')
    mocks.save.mockResolvedValueOnce(false).mockResolvedValueOnce(false)
    await page.click(document.body)
    expect(page.contents()).toHaveLength(1)
    expect(start).not.toHaveBeenCalled()
    expect(page.group(0)?.textContent).toContain('未能开始')

    await page.click(page.find('.comment-thread__trigger')!)
    await page.click([...page.group(0)!.querySelectorAll('button')].find(button => button.textContent?.trim() === '重试')!)
    expect(start).toHaveBeenCalledTimes(1)
    expect(page.group(0)?.textContent).toContain('正在处理')
  })

  it('Agent 在等用户时，只看图标也看得出来', async () => {
    const page = await openDocument({ 0: [comment('a', '预算总额', 0)] })
    start.mockResolvedValueOnce({ success: true, runs: [{ threadId: 'a', agentId: 'review', conversationId: 'conv', status: 'needs_user' }] })
    await page.controller().reply('a', '@审阅 核对')
    const { readDocumentCommentAgentRuns } = await import('@/domains/comments')
    await readDocumentCommentAgentRuns(page.controller()).start({
      threadIds: ['a'], agentId: 'review', model: { modelId: 'model-1', reasoningEffort: null }, message: null,
    })
    await page.display('icons')
    expect(page.handle(0).getAttribute('aria-label')).toBe('1 条评论，需要你处理')
    expect(page.handle(1).getAttribute('aria-label')).toBe('添加评论')
  })
})

describe('三种显示方式', () => {
  it('只看图标：条数只数未解决的，只剩已解决的段落和没有评论时一样；点图标弹出这一段，再点一次关上', async () => {
    const page = await openDocument({
      0: [comment('a', '预算总额', 0), comment('b', '市政', 0), comment('done', '五十万元', 0, resolved)],
      1: [comment('one', '南段', 1), comment('one-done', '北段', 1, resolved)],
      2: [comment('closed', '九月', 2, resolved)],
    })
    await page.display('icons')
    expect(page.column()).toBeNull()
    expect([0, 1, 2].map(block => page.handle(block).textContent)).toEqual(['2', '', ''])
    expect([0, 1, 2].map(block => page.handle(block).classList.contains('is-pinned'))).toEqual([true, true, false])
    expect(page.handle(2).getAttribute('aria-label')).toBe('添加评论')

    await page.click(page.handle(0))
    expect(page.rows(page.popover())).toEqual(['评论 a', '评论 b'])
    await page.click(page.handle(1))
    // 只有一条时直接打开它。
    expect(page.rows(page.popover())).toEqual(['打开：评论 one'])
    await page.click(page.handle(1))
    expect(page.comments.popoverBlockId.value).toBeNull()

    // 解决掉最后一条，卡片没有可显示的内容。
    await page.click(page.handle(1))
    await page.controller().setResolved(['one'], true)
    await settle()
    expect(page.comments.popoverBlockId.value).toBeNull()
    expect(page.handle(1).classList.contains('is-pinned')).toBe(false)
  })

  it('写到一半改显示方式、窗格变窄又变宽：字一直在，写的地方跟着换', async () => {
    const page = await openDocument({ 0: [comment('a', '预算总额', 0)] })
    page.comments.startDraft({ blockId: 'b0' })
    await settle()
    await page.write('写到一半')
    for (const change of [() => page.display('icons'), () => page.display('cards'), () => page.resize(NARROW)]) {
      await change()
      expect(page.composer()?.value).toBe('写到一半')
    }
    // 窗格放不下时自动按图标显示。
    expect(page.popover()).not.toBeNull()
    await page.resize(WIDE)
    expect(page.rows(page.group(0))).toEqual(['输入框', '评论 a'])
    await page.press('Enter')
    expect(page.contents()).toContainEqual(['b0', '写到一半'])
  })

  it('隐藏后标记、图标、卡片都不显示，点到原来的位置没有反应；写新评论时恢复成卡片', async () => {
    const page = await openDocument({ 0: [comment('a', '预算总额', 0), comment('b', '市政', 0)] })
    await page.display('hidden')
    expect([page.column(), page.popover()]).toEqual([null, null])
    expect(page.handle(0).classList.contains('is-pinned')).toBe(false)
    expect(page.comments.surface.value.marks).toBe('active')
    await page.clickMark('a')
    expect(page.controller().activeThreadId.value).toBeNull()

    page.comments.startDraft({ blockId: 'b0' })
    await settle()
    expect(page.view.display).toBe('cards')
    expect(page.rows(page.group(0))).toEqual(['输入框', '评论 a', '评论 b'])
  })
})

it('右侧列表打开时点标记和图标只选中那一条，不弹卡片；写新评论仍有输入框，写完就收起', async () => {
  const page = await openDocument({ 0: [comment('a', '预算总额', 0), comment('b', '市政', 0)] })
  page.view.setListOpen(true)
  await settle()
  expect(page.column()).toBeNull()
  await page.clickMark('b')
  expect(page.controller().activeThreadId.value).toBe('b')
  await page.click(page.handle(0))
  expect(page.controller().activeThreadId.value).toBe('a')
  // 对照着列表改正文，列表里选中的那条要留着。
  await page.click(page.editor.view.dom)
  expect(page.controller().activeThreadId.value).toBe('a')
  expect(page.comments.popoverBlockId.value).toBeNull()

  page.comments.startDraft({ blockId: 'b1' })
  await settle()
  expect(page.rows(page.popover())).toEqual(['输入框'])
  await page.write('写给列表')
  await page.press('Enter')
  expect(page.contents()).toContainEqual(['b1', '写给列表'])
  expect(page.comments.popoverBlockId.value).toBeNull()
})

it('换一份文档时上一份打开的卡片关掉', async () => {
  const page = await openDocument({ 0: [comment('a', '预算总额', 0), comment('b', '市政', 0)] })
  await page.display('icons')
  await page.click(page.handle(0))
  expect(page.comments.popoverBlockId.value).toBe('b0')
  await page.open('other')
  expect(page.comments.popoverBlockId.value).toBeNull()
})

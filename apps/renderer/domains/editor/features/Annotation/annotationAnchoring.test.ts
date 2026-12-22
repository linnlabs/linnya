// @vitest-environment jsdom
import type { JSONContent } from '@tiptap/core'
import { Editor } from '@tiptap/vue-3'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { closeHistory } from '@tiptap/pm/history'
import { TextSelection } from '@tiptap/pm/state'
import { CellSelection } from '@tiptap/pm/tables'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  captureDocumentCommentQuote,
  createMarkdownAnnotation,
  type MarkdownAnnotation,
  type MarkdownRevisionCommit,
  type MarkdownRevisionSnapshot,
} from '@app/schemas'
import { convertBlockEventsToDocJson } from 'src/domains/markdown'
import { parseMarkdownToBlocksInNode } from 'src/domains/markdown/features/normalization'

vi.hoisted(() => {
  Object.defineProperty(window, 'electronAPI', { configurable: true, value: {} })
  // jsdom 没有排版：点击时表格插件会按坐标找单元格，这里没有命中。
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => null })
})
const mocks = vi.hoisted(() => ({ read: vi.fn(), commit: vi.fn(), dirty: vi.fn(), report: vi.fn(), saveComments: vi.fn() }))
vi.mock('@/shared/ipc/workspaceGateway', () => ({
  workspaceGateway: { 'read-document': mocks.read, 'commit-markdown-revision': mocks.commit },
}))
vi.mock('../../../../shared/services/markdownService', () => ({
  parseMarkdown: vi.fn(), parseMarkdownToBlocksByStreaming: vi.fn(),
}))
// 与生产同一份 WASM parser；jsdom 下通过正式 Node 加载端口取得真实 BlockEvent。
vi.mock('../../services/markdownRuntime/parser', async () => {
  const { parseMarkdownToBlocksInNode: parse } = await import('src/domains/markdown/features/normalization')
  return { parseMarkdownToBlockEvents: parse }
})

import { useDocumentComments, type DocumentCommentsController } from '@/domains/comments'
import { getAllExtensions } from '../../core/extensionRegistry'
import { INTERNAL_SLICE_MIME } from '../../extensions/clipboard/definitions/internalClipboard'
import { handleInternalSlicePaste } from '../../extensions/clipboard/orchestration/handleInternalSlicePaste'
import {
  beginMarkdownDocumentSession, closeMarkdownDocumentSession, loadMarkdownDocumentSession, saveMarkdownDocumentSession, syncMarkdownDocumentSession,
} from '../document-session'
import { useRevisionStore } from '../Revision/runtime'
import { buildBlockMenuContextFromRootBlockId } from '../blockActionMenu/functions/buildBlockMenuContextFromRootBlockId'
import { commonProvider } from '../blockActionMenu/providers/commonProvider'
import { readAnnotationAnchors } from './extensions/AnnotationAnchorExtension'
import { emphasizeAnnotationMarks } from './extensions/annotationMarkPlugin'
import { readOpenedComments } from './orchestration/editorDocumentComments'
import { readAnnotationsFromDocument } from './functions/annotationDocumentState'
import { resolveAnnotationTarget } from './functions/resolveAnnotationTarget'

const timestamp = '2026-12-01T00:00:00Z'
const manual = (id: string): MarkdownAnnotation => createMarkdownAnnotation({
  id, content: `批注 ${id}`, author: 'User', timestamp, meta: { source: 'manual' },
})

/** 选中第 `block` 段起的几个字写批注；结尾可以落在后面的段落。 */
function on(id: string, texts: readonly string[], block: number, selected: string, end?: { block: number; selected: string }): MarkdownAnnotation {
  const start = texts[block].indexOf(selected)
  const last = end ? texts[end.block].indexOf(end.selected) + end.selected.length : start + selected.length
  return {
    ...manual(id),
    quote: captureDocumentCommentQuote(index => texts[block + index] ?? null, {
      start, end: { block: end ? end.block - block : 0, offset: last },
    }),
  }
}

const documentOf = (texts: readonly string[], annotations: Record<number, MarkdownAnnotation[]>): JSONContent => ({
  type: 'doc',
  content: texts.map((text, index) => ({
    type: 'rootBlock',
    attrs: { id: `b${index}`, annotations: annotations[index] ?? [] },
    content: [{ type: 'baseBlock', attrs: { id: `i${index}`, blockType: 'base' }, ...(text ? { content: [{ type: 'text', text }] } : {}) }],
  })),
})

const rewrite = (blockId: string, newMarkdown: string): MarkdownRevisionSnapshot['pendingRevisions'][number] => ({
  id: `p-${blockId}`, revision: 1, blockId, newMarkdown, source: 'ai', operation: 'update',
  metaJson: JSON.stringify({ operation: 'update' }), createdAt: 1, updatedAt: 1,
})

const editors: Editor[] = []
const cleanups: Array<() => void> = []

/** 用生产扩展打开一篇文档；`saved` 就是数据库里的那一份，保存、接受、拒绝都落在它上面。 */
async function openDocument(texts: readonly string[], annotations: Record<number, MarkdownAnnotation[]> = {},
  pendingRevisions: MarkdownRevisionSnapshot['pendingRevisions'] = [], content = documentOf(texts, annotations)) {
  let saved: MarkdownRevisionSnapshot = { content, pendingRevisions, versionNumber: 1 }
  setActivePinia(createPinia())
  const createEditor = async () => {
    const editor = new Editor({ extensions: getAllExtensions({ findReplaceStore: null }) })
    editors.push(editor)
    // 回车、退格由扩展在 create 之后登记，等它完成才是用户能打字的编辑器。
    await new Promise<void>(resolve => { editor.on('create', () => resolve()) })
    mocks.read.mockResolvedValueOnce({ success: true, data: saved })
    const session = beginMarkdownDocumentSession(editor, 'doc', {
      setDirty: mocks.dirty, reportError: mocks.report, saveComments: mocks.saveComments,
    })
    await loadMarkdownDocumentSession(editor, session)
    const opened = readOpenedComments(editor)
    if (!opened) throw new Error('正文打开后没有登记评论')
    return { editor, opened, comments: opened.controller }
  }
  const opened = await createEditor()
  const { editor } = opened
  const positionOf = (text: string) => {
    let found: number | null = null
    editor.state.doc.descendants((node, position) => {
      const offset = node.isText && found === null ? node.text!.indexOf(text) : -1
      if (offset >= 0) found = position + offset
    })
    if (found === null) throw new Error(`正文里没有：${text}`)
    return found
  }
  return {
    ...opened,
    positionOf,
    saved: () => saved,
    setSaved: (next: Partial<MarkdownRevisionSnapshot>) => { saved = { ...saved, ...next } },
    /** 在这几个字前面或后面打字；每次都是单独一步撤销。 */
    type: (text: string, at: number) => editor.view.dispatch(closeHistory(editor.state.tr).insertText(text, at)),
    remove: (text: string) => {
      const from = positionOf(text)
      editor.view.dispatch(closeHistory(editor.state.tr).delete(from, from + text.length))
    },
    cursor: (at: number) => editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, at))),
    save: async () => {
      mocks.read.mockResolvedValueOnce({ success: true, data: saved })
      mocks.commit.mockImplementationOnce(async (request: MarkdownRevisionCommit) => {
        saved = { ...saved, content: request.baseline, versionNumber: saved.versionNumber + 1 }
        return { success: true, data: saved }
      })
      await saveMarkdownDocumentSession(editor, 'doc')
    },
    sync: () => {
      mocks.read.mockResolvedValueOnce({ success: true, data: saved })
      return syncMarkdownDocumentSession(editor, 'doc')
    },
    reopen: createEditor,
  }
}

/** 正文上画了标记的字，按出现顺序连起来。 */
function drawn(editor: Editor, id: string): string {
  return [...editor.view.dom.querySelectorAll(`.annotation-mark[data-annotation-id="${id}"]`)].map(mark => mark.textContent).join('')
}

/** 批注现在指着的正文，不含还没接受的新增文字；`null` 是“原文已改动”，跨段的用 `|` 分开。 */
function pointed(editor: Editor, id: string): string | null {
  const anchor = readAnnotationAnchors(editor.state).get(id)
  // 正文上画的标记另外随编辑平移，必须与跟踪的位置处处一致。
  expect(drawn(editor, id)).toBe(anchor?.range && anchor.attached && !anchor.resolved
    ? editor.state.doc.textBetween(anchor.range.from, anchor.range.to) : '')
  const range = anchor?.range
  if (!range) return null
  const texts: string[] = []
  editor.state.doc.nodesBetween(range.from, range.to, (node, position) => {
    if (node.isTextblock) texts.push('')
    if (!node.isText || node.marks.some(mark => mark.attrs.changeType === 'insert')) return
    texts[texts.length - 1] += node.text!.slice(Math.max(0, range.from - position), range.to - position)
  })
  return texts.join('|')
}
const press = (editor: Editor, key: string) => editor.view.dom.dispatchEvent(
  new KeyboardEvent('keydown', { key, code: key, bubbles: true, cancelable: true }),
)
const blockOf = (editor: Editor, id: string) => (
  readAnnotationsFromDocument(editor.state.doc).filter(annotation => annotation.id === id).map(annotation => annotation.blockId)
)
const storedQuote = (doc: MarkdownRevisionSnapshot['content'], editor: Editor, id: string) => (
  readAnnotationsFromDocument(editor.schema.nodeFromJSON(doc)).find(annotation => annotation.id === id)?.quote
)
const idOf = (doc: ProseMirrorNode, index: number): string => doc.child(index).attrs.id

beforeEach(() => {
  vi.clearAllMocks()
  mocks.read.mockReset()
  mocks.commit.mockReset()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  cleanups.splice(0).forEach(cleanup => cleanup())
  editors.splice(0).forEach(editor => editor.destroy())
  vi.restoreAllMocks()
})

const PLAN = ['预算总额为五十万元，由市政承担。', '北段先行施工，南段随后。', '工期三个月。']

describe('正文编辑后批注仍指着原来的字', () => {
  it('同一处多条、部分重叠和跨段的批注，前面、里面打字都跟着走，紧挨着打的字不算', async () => {
    const page = await openDocument(PLAN, {
      0: [on('a', PLAN, 0, '五十万元'), on('same', PLAN, 0, '五十万元'), on('overlap', PLAN, 0, '总额为五十')],
      1: [on('cross', PLAN, 1, '南段随后', { block: 2, selected: '工期' })],
    })
    const { editor, positionOf, type } = page
    expect(['a', 'same', 'overlap', 'cross'].map(id => pointed(editor, id)))
      .toEqual(['五十万元', '五十万元', '总额为五十', '南段随后。|工期'])

    const before = editor.state.doc
    type('今年', positionOf('预算'))
    type('约', positionOf('五十万元'))
    type('整', positionOf('，由市政'))
    type('五', positionOf('十万元'))
    expect(pointed(editor, 'a')).toBe('五五十万元')
    expect(pointed(editor, 'same')).toBe('五五十万元')
    expect(pointed(editor, 'overlap')).toBe('总额为约五五十')
    type('整体', positionOf('工期'))
    expect(pointed(editor, 'cross')).toBe('南段随后。|整体工期')
    // 位置只在编辑器里跟踪，打字期间文档里的批注一个字都不改。
    for (const index of [0, 1]) expect(editor.state.doc.child(index).attrs.annotations).toBe(before.child(index).attrs.annotations)
  })

  it('删掉一部分缩短、全部删掉退回整段，撤销后都接回原来的长度', async () => {
    const page = await openDocument(PLAN, { 0: [on('a', PLAN, 0, '五十万元')] })
    const { editor, remove } = page
    remove('万元')
    expect(pointed(editor, 'a')).toBe('五十')
    remove('五十')
    expect(pointed(editor, 'a')).toBeNull()
    expect(blockOf(editor, 'a')).toEqual(['b0'])
    editor.commands.undo()
    expect(pointed(editor, 'a')).toBe('五十')
    editor.commands.undo()
    expect(pointed(editor, 'a')).toBe('五十万元')
    editor.commands.redo()
    expect(pointed(editor, 'a')).toBe('五十')
  })

  it('选中原文直接打成别的字，批注不会指到新打的字上；整段删掉再撤销，批注和位置都回来', async () => {
    const page = await openDocument(PLAN, { 0: [on('a', PLAN, 0, '五十万元')] })
    const { editor, positionOf } = page
    const from = positionOf('五十万元')
    editor.view.dispatch(closeHistory(editor.state.tr).insertText('待定', from, from + 4))
    expect(pointed(editor, 'a')).toBeNull()
    editor.commands.undo()
    expect(pointed(editor, 'a')).toBe('五十万元')

    editor.view.dispatch(closeHistory(editor.state.tr).delete(0, editor.state.doc.child(0).nodeSize))
    expect(readAnnotationsFromDocument(editor.state.doc)).toEqual([])
    editor.commands.undo()
    expect(blockOf(editor, 'a')).toEqual(['b0'])
    expect(pointed(editor, 'a')).toBe('五十万元')
  })

  it('同样的字出现多次时认得是哪一处；剪走后贴到别的段落，批注留在原段并写明原文已改动', async () => {
    const texts = ['苹果很甜，香蕉很甜，梨也很甜。', '别处。']
    const page = await openDocument(texts, { 0: [{
      ...manual('a'),
      quote: captureDocumentCommentQuote(() => texts[0], { start: texts[0].indexOf('香蕉') + 2, end: { block: 0, offset: texts[0].indexOf('香蕉') + 4 } }),
    }] })
    const { editor, positionOf, type } = page
    const at = positionOf('香蕉') + 2
    type('前面加字', positionOf('苹果'))
    expect(readAnnotationAnchors(editor.state).get('a')?.range?.from).toBe(at + 4)

    editor.view.dispatch(closeHistory(editor.state.tr).delete(at + 4, at + 6))
    expect(pointed(editor, 'a')).toBeNull()
    type('很甜', positionOf('别处'))
    expect(pointed(editor, 'a')).toBeNull()
    expect(blockOf(editor, 'a')).toEqual(['b0'])
  })

  it('转成标题仍指着原来的字；转成代码块后没有可以评论的字，转回来又接上', async () => {
    const page = await openDocument(PLAN, { 0: [on('a', PLAN, 0, '五十万元')] })
    const { editor } = page
    const { headingBlock, codeBlock } = editor.schema.nodes
    const convert = (type: typeof headingBlock) => {
      const root = editor.state.doc.child(0)
      editor.view.dispatch(closeHistory(editor.state.tr).replaceWith(1, root.nodeSize - 1, type.create({ id: 'next' }, root.firstChild!.content)))
    }
    convert(headingBlock)
    expect(pointed(editor, 'a')).toBe('五十万元')
    convert(codeBlock)
    expect(pointed(editor, 'a')).toBeNull()
    editor.commands.undo()
    expect(pointed(editor, 'a')).toBe('五十万元')
  })
})

describe('正文上的标记', () => {
  it('同一处几条各画一层，已解决的不画；点标记按最里层在前给出这一处的全部批注，加深只换标记不改文档', async () => {
    const page = await openDocument(PLAN, {
      0: [on('a', PLAN, 0, '五十万元'), on('b', PLAN, 0, '总额为五十'), { ...on('done', PLAN, 0, '市政'), state: 'resolved', resolvedAt: timestamp }],
    })
    const { editor, comments } = page
    expect([drawn(editor, 'a'), drawn(editor, 'b'), drawn(editor, 'done')]).toEqual(['五十万元', '总额为五十', ''])
    const opened = vi.fn()
    const hovered = vi.fn()
    editor.on('annotationMarkHover', hovered)
    editor.on('annotationMarkOpen', opened)
    const overlap = [...editor.view.dom.querySelectorAll('.annotation-mark .annotation-mark')].find(mark => mark.textContent === '五十')!
    overlap.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    expect(new Set(hovered.mock.lastCall?.[0].annotationIds)).toEqual(new Set(['a', 'b']))
    overlap.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(opened.mock.lastCall?.[0].annotationIds).toEqual([
      overlap.getAttribute('data-annotation-id'), overlap.parentElement?.getAttribute('data-annotation-id'),
    ])

    const before = editor.state.doc
    editor.view.dispatch(emphasizeAnnotationMarks(editor.state, new Set(['b']))!)
    expect(editor.view.dom.querySelectorAll('.annotation-mark.is-active').length).toBeGreaterThan(0)
    expect([...editor.view.dom.querySelectorAll('.annotation-mark.is-active')].every(mark => mark.getAttribute('data-annotation-id') === 'b')).toBe(true)
    expect(editor.state.doc).toBe(before)
    expect(emphasizeAnnotationMarks(editor.state, new Set(['b']))).toBeNull()

    await comments.setResolved(['a'], true)
    await comments.setResolved(['done'], false)
    expect([drawn(editor, 'a'), drawn(editor, 'b'), drawn(editor, 'done')]).toEqual(['', '总额为五十', '市政'])
  })

  it('原文被删光后卡片写明原文已改动，撤销后不再写', async () => {
    const { editor, comments, remove } = await openDocument(PLAN, { 0: [on('a', PLAN, 0, '五十万元')] })
    expect(comments.threads.value[0].anchor).toBe('current')
    remove('五十万元')
    expect(comments.threads.value[0]).toMatchObject({ target: { part: 'b0' }, anchor: 'changed' })
    editor.commands.undo()
    expect(comments.threads.value[0].anchor).toBe('current')
  })
})

describe('拆段与合段', () => {
  it('拆段后批注跟着那几个字到新段落，撤销回到原处，重做再过去，不重复不丢失', async () => {
    const page = await openDocument(PLAN, { 1: [on('front', PLAN, 1, '北段'), on('back', PLAN, 1, '南段'), manual('whole')] })
    const { editor, positionOf, cursor } = page
    cursor(positionOf('南段'))
    press(editor, 'Enter')
    const added = idOf(editor.state.doc, 2)
    expect(editor.state.doc.child(2).textContent).toBe('南段随后。')
    expect([blockOf(editor, 'front'), blockOf(editor, 'back'), blockOf(editor, 'whole')]).toEqual([['b1'], [added], ['b1']])
    expect([pointed(editor, 'front'), pointed(editor, 'back')]).toEqual(['北段', '南段'])
    editor.commands.undo()
    expect([blockOf(editor, 'front'), blockOf(editor, 'back'), blockOf(editor, 'whole')]).toEqual([['b1'], ['b1'], ['b1']])
    expect([pointed(editor, 'front'), pointed(editor, 'back')]).toEqual(['北段', '南段'])
    editor.commands.redo()
    expect(blockOf(editor, 'back')).toEqual([idOf(editor.state.doc, 2)])
    expect(pointed(editor, 'back')).toBe('南段')
  })

  it('合段后两段的批注都在，撤销各回各段；空段落上的批注也不丢', async () => {
    const texts = ['第一段。', '第二段。', '']
    const page = await openDocument(texts, {
      0: [on('a', texts, 0, '第一')], 1: [on('b', texts, 1, '第二'), manual('whole')], 2: [manual('empty')],
    })
    const { editor, positionOf, cursor } = page
    cursor(positionOf('第二段'))
    press(editor, 'Backspace')
    await Promise.resolve()
    expect(editor.state.doc.child(0).textContent).toBe('第一段。第二段。')
    expect(['a', 'b', 'whole'].map(id => blockOf(editor, id))).toEqual([['b0'], ['b0'], ['b0']])
    expect([pointed(editor, 'a'), pointed(editor, 'b')]).toEqual(['第一', '第二'])
    editor.commands.undo()
    expect(['a', 'b', 'whole'].map(id => blockOf(editor, id))).toEqual([['b0'], ['b1'], ['b1']])
    expect([pointed(editor, 'a'), pointed(editor, 'b')]).toEqual(['第一', '第二'])

    cursor(editor.state.doc.content.size - 2)
    press(editor, 'Backspace')
    expect(blockOf(editor, 'empty')).toEqual(['b1'])
  })

  it('从上一段中间选到下一段中间删掉，剩下的字合成一段，仍在的批注都在；下一段全删掉时它的批注一起删', async () => {
    const page = await openDocument(PLAN, {
      0: [on('a', PLAN, 0, '预算')], 1: [on('b', PLAN, 1, '南段'), manual('whole')], 2: [manual('last')],
    })
    const { editor, positionOf } = page
    editor.view.dispatch(closeHistory(editor.state.tr).delete(positionOf('五十'), positionOf('南段')))
    expect(['a', 'b', 'whole'].map(id => blockOf(editor, id))).toEqual([['b0'], ['b0'], ['b0']])
    expect(pointed(editor, 'b')).toBe('南段')
    editor.view.dispatch(closeHistory(editor.state.tr).delete(positionOf('南段'), positionOf('工期') + PLAN[2].length))
    expect(blockOf(editor, 'last')).toEqual([])
    expect(blockOf(editor, 'b')).toEqual(['b0'])
    expect(pointed(editor, 'b')).toBeNull()
  })
})

describe('保存与重新打开', () => {
  it('保存时把变了的原文一起写入，不触发新一轮保存，也不进撤销；重新打开指着同样的字', async () => {
    const page = await openDocument(PLAN, { 0: [on('a', PLAN, 0, '五十万元')], 1: [on('gone', PLAN, 1, '北段')] })
    const { editor, positionOf, type, remove, save } = page
    const goneQuote = storedQuote(page.saved().content, editor, 'gone')
    type('（', positionOf('预算'))
    type('余', positionOf('万元'))
    remove('北段')
    await save()
    expect(storedQuote(page.saved().content, editor, 'a')).toMatchObject({ start: 6, text: '五十余万元', before: '（预算总额为' })
    // 找不到的保留存着的那份，它是以后唯一能找回来的依据。
    expect(storedQuote(page.saved().content, editor, 'gone')).toEqual(goneQuote)
    expect(mocks.dirty).toHaveBeenLastCalledWith(false)

    const commits = mocks.commit.mock.calls.length
    const documentBefore = editor.state.doc
    await save()
    expect(editor.state.doc).toBe(documentBefore)
    expect(mocks.commit.mock.calls.length).toBe(commits + 1)

    const reopened = await page.reopen()
    expect(pointed(reopened.editor, 'a')).toBe('五十余万元')
    expect(pointed(reopened.editor, 'gone')).toBeNull()

    // 撤销的是用户的编辑，不是写回原文那一步。
    editor.commands.undo()
    expect(editor.state.doc.child(1).textContent).toBe(PLAN[1])
    expect(pointed(editor, 'gone')).toBe('北段')
    editor.commands.undo()
    expect(pointed(editor, 'a')).toBe('五十万元')
  })

  it('本地正在打字时远端追加了批注、另有人回复，保存后正文、回复和原文都在，不报冲突', async () => {
    const page = await openDocument(PLAN, { 0: [on('a', PLAN, 0, '五十万元')] })
    const { editor, positionOf, type, save, sync } = page
    type('约', positionOf('预算'))
    const reply = { id: 'r', content: '收到', author: '同事', createdAt: timestamp }
    page.setSaved({ versionNumber: 2, content: documentOf(PLAN, {
      0: [{ ...on('a', PLAN, 0, '五十万元'), replies: [reply] }, on('b', PLAN, 0, '市政')],
    }) })
    await sync()
    expect([pointed(editor, 'a'), pointed(editor, 'b')]).toEqual(['五十万元', '市政'])
    type('又', positionOf('万元'))
    await save()
    const reopened = await page.reopen()
    const stored = readAnnotationsFromDocument(reopened.editor.state.doc)
    expect(reopened.editor.state.doc.child(0).textContent).toBe('约预算总额为五十又万元，由市政承担。')
    expect(stored.map(annotation => [annotation.id, annotation.replies.length, annotation.quote?.text]))
      .toEqual([['a', 1, '五十又万元'], ['b', 0, '市政']])
    expect(mocks.report).not.toHaveBeenCalled()
  })

  it('合段并保存后别处改了另一段、有人回复：撤销合段时回复跟着评论回到原段，别处的改动不受影响', async () => {
    const page = await openDocument(PLAN, { 1: [on('b', PLAN, 1, '北段先行')] })
    const { editor, positionOf, cursor, save, sync } = page
    cursor(positionOf('北段'))
    press(editor, 'Backspace')
    await save()
    expect(blockOf(editor, 'b')).toEqual(['b0'])

    const merged = editor.state.doc.child(0)
    const annotations: MarkdownAnnotation[] = readAnnotationsFromDocument(editor.state.doc).map(({ blockId: _, ...annotation }) =>
      ({ ...annotation, replies: [{ id: 'r', content: '收到', author: 'AI', createdAt: timestamp, meta: { source: 'agent' } }] }))
    page.setSaved({ versionNumber: 9, content: { type: 'doc', content: [
      { ...merged.toJSON(), attrs: { ...merged.attrs, annotations } },
      ...documentOf(['工期改为四个月。'], {}).content!.map(root => ({ ...root, attrs: { ...root.attrs, id: 'b2' } })),
    ] } })
    await sync()

    const replies = () => readAnnotationsFromDocument(editor.state.doc).map(({ id, blockId, replies: list }) => [id, blockId, list.length])
    expect(replies()).toEqual([['b', 'b0', 1]])
    editor.commands.undo()
    expect(replies()).toEqual([['b', 'b1', 1]])
    expect(pointed(editor, 'b')).toBe('北段先行')
    expect(editor.state.doc.lastChild?.textContent).toBe('工期改为四个月。')
    editor.commands.redo()
    expect(replies()).toEqual([['b', 'b0', 1]])
    expect(pointed(editor, 'b')).toBe('北段先行')
  })

  it('改批注内容、标记已解决、重新打开都不丢原文；写批注期间正文改了，确认时按现在的字记下', async () => {
    const page = await openDocument(PLAN, { 0: [on('a', PLAN, 0, '五十万元')] })
    const { editor, opened, comments, positionOf, type } = page
    await comments.edit('a', '改过的批注')
    await comments.setResolved(['a'], true)
    await comments.setResolved(['a'], false)
    await comments.reply('a', '回复')
    expect(readAnnotationsFromDocument(editor.state.doc)[0]).toMatchObject({ content: '改过的批注', quote: { text: '五十万元' } })

    const draftId = opened.startDraft({ blockId: 'b1', quote: on('x', PLAN, 1, '先行施工').quote })!
    opened.writeDraft('新批注')
    type('分两期', positionOf('施工'))
    opened.submitDraft()
    expect(readAnnotationsFromDocument(editor.state.doc).find(({ id }) => id === draftId)?.quote?.text).toBe('先行分两期施工')
    expect(pointed(editor, draftId)).toBe('先行分两期施工')
  })
})

describe('待审修订', () => {
  /** 后端接受：块内容换成提议的正式物化结果，块上的批注沿用提交的基线。 */
  async function decided(request: MarkdownRevisionCommit, revisions: MarkdownRevisionSnapshot['pendingRevisions']): Promise<JSONContent> {
    const content = structuredClone(request.baseline) as JSONContent
    if (request.decision?.mode !== 'accept') return content
    for (const revision of revisions) {
      const next = convertBlockEventsToDocJson(await parseMarkdownToBlocksInNode(revision.newMarkdown))?.content?.[0]?.content
      for (const root of content.content ?? []) if (root.attrs?.id === revision.blockId) root.content = next as JSONContent[]
    }
    return content
  }
  async function openRewrite() {
    const texts = ['预算总额为 50 万元，由市政承担。', '后文。']
    const revisions = [rewrite('b0', '今年预算总额为 60 万元，全部由市政承担。')]
    const page = await openDocument(texts, {
      0: [on('number', texts, 0, '50'), on('owner', texts, 0, '市政承担'), on('budget', texts, 0, '预算总额')],
    }, revisions)
    mocks.commit.mockImplementationOnce(async (request: MarkdownRevisionCommit) => {
      page.setSaved({ content: await decided(request, revisions), versionNumber: 2, pendingRevisions: request.decision?.mode === 'resolve' ? revisions : [] })
      return { success: true, data: page.saved() }
    })
    return page
  }

  it('显示修订时仍指着正文里的字，新增的字不算原文，也不会因此变成未保存', async () => {
    const { editor } = await openRewrite()
    expect(editor.state.doc.child(0).textContent).toContain('60')
    expect(['number', 'owner', 'budget'].map(id => pointed(editor, id))).toEqual(['50', '市政承担', '预算总额'])
    expect(mocks.dirty).toHaveBeenLastCalledWith(false)
  })

  it('接受后指着接受后的字：被整个替换的数字指到新数字；重新打开仍然一致', async () => {
    const page = await openRewrite()
    await useRevisionStore(page.editor).acceptAllRevisionsInDocument()
    expect(page.editor.state.doc.child(0).textContent).toBe('今年预算总额为 60 万元，全部由市政承担。')
    const reopened = await page.reopen()
    for (const editor of [page.editor, reopened.editor]) {
      expect(['number', 'owner', 'budget'].map(id => pointed(editor, id))).toEqual(['60', '市政承担', '预算总额'])
    }
    expect(mocks.dirty).toHaveBeenLastCalledWith(false)
  })

  it('拒绝后指着原来的字，审阅期间打的字也算进去', async () => {
    const page = await openRewrite()
    page.type('全额', page.positionOf('承担'))
    await useRevisionStore(page.editor).rejectAllRevisionsInDocument()
    expect(page.editor.state.doc.child(0).textContent).toBe('预算总额为 50 万元，由市政全额承担。')
    expect(['number', 'owner', 'budget'].map(id => pointed(page.editor, id))).toEqual(['50', '市政全额承担', '预算总额'])
  })

  it('表格里插入了整行：显示时、接受后都指着原来那一格的字', async () => {
    const parse = async (markdown: string) => {
      const content = convertBlockEventsToDocJson(await parseMarkdownToBlocksInNode(markdown))?.content?.[0]?.content
      return content as JSONContent[]
    }
    const quote = captureDocumentCommentQuote(() => '项目\n金额\n铺装\n五十万元\n照明\n二十万元', { start: 17, end: { block: 0, offset: 19 } })
    const revisions = [rewrite('t', '| 项目 | 金额 |\n| --- | --- |\n| 铺装 | 五十万元 |\n| 绿化 |  |\n| 照明 | 约二十万元 |')]
    const page = await openDocument([], {}, revisions, { type: 'doc', content: [
      { type: 'rootBlock', attrs: { id: 't', annotations: [{ ...manual('cell'), quote }] },
        content: await parse('| 项目 | 金额 |\n| --- | --- |\n| 铺装 | 五十万元 |\n| 照明 | 二十万元 |') },
    ] })
    expect(quote.text).toBe('二十')
    expect(page.editor.state.doc.textContent).toContain('绿化')
    expect(pointed(page.editor, 'cell')).toBe('二十')
    mocks.commit.mockImplementationOnce(async (request: MarkdownRevisionCommit) => {
      page.setSaved({ content: await decided(request, revisions), versionNumber: 2, pendingRevisions: [] })
      return { success: true, data: page.saved() }
    })
    await useRevisionStore(page.editor).acceptAllRevisionsInDocument()
    expect(storedQuote(page.saved().content, page.editor, 'cell')).toMatchObject({ text: '二十', before: '铺装\n五十万元\n绿化\n\n照明\n约' })
    expect(pointed(page.editor, 'cell')).toBe('二十')

    // 选中几个单元格说不清是哪几个字，批注整张表。
    const { doc, tr } = page.editor.state
    const cells: number[] = []
    doc.descendants((node, position) => { if (node.type.name === 'tableCell') cells.push(position) })
    const selected = page.editor.state.apply(tr.setSelection(CellSelection.create(doc, cells[0], cells[1])))
    expect(resolveAnnotationTarget(selected)).toEqual({ blockId: 't' })
  })

  it('只接受其中一处新增，批注按留下的正文记下原文', async () => {
    const page = await openRewrite()
    const from = page.positionOf('今年')
    await useRevisionStore(page.editor).acceptSingleRevision('b0', from, from + 2)
    expect(storedQuote(page.saved().content, page.editor, 'number')).toMatchObject({ text: '50', start: 8, before: '今年预算总额为 ' })
    expect(pointed(page.editor, 'number')).toBe('50')
  })
})

function commentsOf(documentId = 'doc'): DocumentCommentsController {
  const controller = useDocumentComments(documentId).value
  if (!controller) throw new Error(`没有登记评论：${documentId}`)
  return controller
}
const bodies = () => commentsOf().threads.value.map(thread => [thread.body, ...thread.replies.map(reply => reply.body)].join('/'))
const replied = (annotation: MarkdownAnnotation, ...contents: string[]): MarkdownAnnotation => ({
  ...annotation,
  replies: contents.map(content => ({ id: `r-${content}`, content, author: 'User', createdAt: timestamp, meta: { source: 'manual' } })),
})

function pasteSlice(editor: Editor, clipboard: string): void {
  const event = new Event('paste')
  Object.assign(event, { clipboardData: { getData: (type: string) => type === INTERNAL_SLICE_MIME ? clipboard : '' } })
  expect(handleInternalSlicePaste(editor.view, event as ClipboardEvent)).toBe(true)
}

describe('编辑器提供的评论', () => {
  it('列出全部讨论，按文字先后排，写明原文还在不在；打字不影响别的段落，没有变化时不更新', async () => {
    const { editor, type, positionOf, remove } = await openDocument(PLAN, {
      0: [on('late', PLAN, 0, '市政'), manual('whole'), on('early', PLAN, 0, '总额')],
      2: [{ ...on('done', PLAN, 2, '三个月'), state: 'resolved', resolvedAt: timestamp }],
    })
    const comments = commentsOf()
    const before = comments.threads.value
    expect(before.map(thread => [thread.id, thread.anchor, thread.target.excerpt, thread.resolvedAt !== null])).toEqual([
      ['whole', 'current', PLAN[0], false], ['early', 'current', '总额', false],
      ['late', 'current', '市政', false], ['done', 'current', '三个月', true],
    ])

    type('先行', positionOf('随后'))
    expect(comments.threads.value).toBe(before)
    remove('市政')
    // 原文没有了就退回整段，和这一段的整段评论一样排在最前。
    expect(comments.threads.value.map(thread => [thread.id, thread.anchor]))
      .toEqual([['late', 'changed'], ['whole', 'current'], ['early', 'current'], ['done', 'current']])
    expect(comments.threads.value[2]).toBe(before[1])
    expect(comments.threads.value[3]).toBe(before[3])
    editor.commands.undo()
    expect(comments.threads.value).toEqual(before)
  })

  it('新增、回复、修改、标为已解决都写进正文并立即保存，撤销只退回打的字', async () => {
    const { editor, type, positionOf } = await openDocument(PLAN, { 0: [on('a', PLAN, 0, '五十万元')] })
    const comments = commentsOf()
    type('今年', positionOf('预算'))
    mocks.saveComments.mockClear()
    expect(await comments.create({ part: 'b1', quote: on('x', PLAN, 1, '南段').quote ?? null, body: ' 南段何时开工 ' })).toEqual({ ok: true })
    expect(await comments.reply('a', '已核对')).toEqual({ ok: true })
    const replyId = comments.threads.value[0].replies[0].id
    expect(await comments.edit(replyId, '已经核对过')).toEqual({ ok: true })
    expect(await comments.setResolved(['a'], true)).toEqual({ ok: true })
    expect(mocks.saveComments).toHaveBeenCalledTimes(4)

    editor.commands.undo()
    expect(editor.state.doc.child(0).textContent).toBe(PLAN[0])
    expect(bodies()).toEqual(['批注 a/已经核对过', '南段何时开工'])
    expect(comments.threads.value[0].resolvedAt).not.toBeNull()
    editor.commands.redo()
    expect(editor.state.doc.child(0).textContent).toBe(`今年${PLAN[0]}`)
    expect(bodies()).toEqual(['批注 a/已经核对过', '南段何时开工'])

    expect(await comments.create({ part: 'gone', quote: null, body: '没有这一段' })).toEqual({ ok: false, code: 'part_not_found' })
    expect(await comments.create({ part: 'b2', quote: on('x', PLAN, 1, '南段').quote ?? null, body: '不在这一段' }))
      .toEqual({ ok: false, code: 'quote_not_found' })
    expect(await comments.setResolved(['a', 'gone'], false)).toEqual({ ok: false, code: 'comment_not_found' })
    expect(comments.threads.value[0].resolvedAt).not.toBeNull()
  })

  it('合段以后写的评论和回复，撤销合段时留着，说的是哪一段的字就回哪一段；合段后删掉的不复活', async () => {
    const { editor, cursor, positionOf } = await openDocument(PLAN, {
      0: [on('a', PLAN, 0, '五十万元')], 1: [on('b', PLAN, 1, '北段'), on('gone', PLAN, 1, '施工')],
    })
    const comments = commentsOf()
    cursor(positionOf('北段先行'))
    press(editor, 'Backspace')
    expect(editor.state.doc.childCount).toBe(2)
    const joined = [`${PLAN[0]}${PLAN[1]}`]
    await comments.create({ part: 'b0', quote: on('x', joined, 0, '市政').quote ?? null, body: '前一段的' })
    await comments.create({ part: 'b0', quote: on('x', joined, 0, '南段').quote ?? null, body: '后一段的' })
    await comments.reply('b', '合段后回复')
    await comments.remove('gone')

    editor.commands.undo()
    expect(editor.state.doc.childCount).toBe(3)
    expect(comments.threads.value.map(thread => [thread.target.part, thread.body, thread.replies.length, thread.anchor])).toEqual([
      ['b0', '批注 a', 0, 'current'], ['b0', '前一段的', 0, 'current'],
      ['b1', '批注 b', 1, 'current'], ['b1', '后一段的', 0, 'current'],
    ])
    editor.commands.redo()
    expect(editor.state.doc.childCount).toBe(2)
    expect(bodies()).toEqual(['批注 a', '前一段的', '批注 b/合段后回复', '后一段的'])
  })

  it('删掉整段后评论留在列表最后，撤销跟着回来；整段删除前后写的评论都不丢', async () => {
    const { editor } = await openDocument(PLAN, { 0: [on('a', PLAN, 0, '五十万元')] })
    await commentsOf().reply('a', '删之前')
    editor.view.dispatch(closeHistory(editor.state.tr).delete(0, editor.state.doc.child(0).nodeSize))
    await commentsOf().create({ part: 'b2', quote: null, body: '删之后写在别处' })
    expect(commentsOf().threads.value.map(thread => [thread.body, thread.anchor])).toEqual([['删之后写在别处', 'current'], ['批注 a', 'deleted']])
    editor.commands.undo()
    expect(bodies()).toEqual(['批注 a/删之前', '删之后写在别处'])
  })

  it('删除后撤回，整条和一条回复都回到原来的位置；段落换了也跟着字走，已经没有地方放时说明原因', async () => {
    const { editor, cursor, positionOf } = await openDocument(PLAN, {
      0: [replied(manual('one'), '甲', '乙', '丙'), manual('two'), manual('three')], 1: [on('b', PLAN, 1, '南段'), manual('lost')],
    })
    const comments = commentsOf()
    const original = bodies()
    await comments.remove('two')
    await comments.remove('r-乙')
    expect(bodies()).toEqual(['批注 one/甲/丙', '批注 three', '批注 lost', '批注 b'])
    expect(await comments.restore('r-乙')).toEqual({ ok: true })
    expect(await comments.restore('two')).toEqual({ ok: true })
    expect(bodies()).toEqual(original)
    expect(readAnnotationsFromDocument(editor.state.doc).slice(0, 3).map(annotation => annotation.id)).toEqual(['one', 'two', 'three'])
    expect(await comments.restore('two')).toEqual({ ok: false, code: 'comment_not_found' })

    await comments.remove('b')
    await comments.remove('lost')
    cursor(positionOf('北段先行'))
    press(editor, 'Backspace')
    expect(await comments.restore('b')).toEqual({ ok: true })
    expect(comments.threads.value.find(thread => thread.id === 'b')).toMatchObject({ anchor: 'current', target: { part: 'b0' } })
    expect(await comments.restore('lost')).toEqual({ ok: false, code: 'part_not_found' })
  })

  it('正文在别处更新后，正在看的那一条和撤回仍可用', async () => {
    const page = await openDocument(PLAN, { 0: [on('a', PLAN, 0, '五十万元'), on('b', PLAN, 0, '市政')] })
    const comments = commentsOf()
    comments.activeThreadId.value = 'a'
    await comments.remove('b')
    await page.save()
    page.setSaved({ content: documentOf([PLAN[0], PLAN[1], '工期改为四个月。'], { 0: [on('a', PLAN, 0, '五十万元')] }), versionNumber: 9 })
    await page.sync()
    expect(page.editor.state.doc.child(2).textContent).toBe('工期改为四个月。')
    expect(commentsOf()).toBe(comments)
    expect(comments.activeThreadId.value).toBe('a')
    expect(await comments.restore('b')).toEqual({ ok: true })
    expect(comments.threads.value.map(thread => thread.id)).toEqual(['a', 'b'])
  })

  it('换到别的文档以后，旧接口不再登记，拿着它也写不进新文档', async () => {
    const { editor } = await openDocument(PLAN, { 0: [on('a', PLAN, 0, '五十万元')] })
    const previous = commentsOf()
    await previous.remove('a')
    const next = beginMarkdownDocumentSession(editor, 'next', { setDirty: mocks.dirty, reportError: mocks.report })
    expect(useDocumentComments('doc').value).toBeNull()
    mocks.read.mockResolvedValueOnce({ success: true, data: { content: documentOf(PLAN, { 1: [manual('n')] }), pendingRevisions: [], versionNumber: 1 } })
    await loadMarkdownDocumentSession(editor, next)
    const loaded = editor.state.doc
    for (const result of [previous.restore('a'), previous.reply('n', '写错地方'), previous.create({ part: 'b0', quote: null, body: '写错地方' })]) {
      expect(await result).toEqual({ ok: false, code: 'document_not_found' })
    }
    expect(await previous.reveal('n')).toBe(false)
    expect(editor.state.doc).toBe(loaded)
    expect(commentsOf('next').threads.value.map(thread => thread.id)).toEqual(['n'])
    await closeMarkdownDocumentSession(editor, 'next')
    expect(useDocumentComments('next').value).toBeNull()
  })

  it('剪走再粘贴是搬动，评论和回复编号不变；再贴一次或复制出来的是副本，换新编号', async () => {
    const { editor } = await openDocument(PLAN, { 0: [replied(on('a', PLAN, 0, '五十万元'), '甲')] })
    const root = editor.state.doc.child(0)
    const clipboard = JSON.stringify({ version: 1, slice: editor.state.doc.slice(0, root.nodeSize).toJSON() })
    const paste = () => pasteSlice(editor, clipboard)
    editor.view.dispatch(closeHistory(editor.state.tr).delete(0, root.nodeSize))
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.atEnd(editor.state.doc)))
    paste()
    expect(commentsOf().threads.value.map(thread => [thread.id, thread.replies[0].id])).toEqual([['a', 'r-甲']])
    paste()
    const threads = commentsOf().threads.value
    expect(threads.map(thread => thread.body)).toEqual(['批注 a', '批注 a'])
    expect(new Set(threads.flatMap(thread => [thread.id, thread.replies[0].id])).size).toBe(4)
  })

  it('剪走以后别处改了正文，再粘贴仍是搬动：编号不变，列表里只有一条', async () => {
    const page = await openDocument(PLAN, { 0: [replied(on('a', PLAN, 0, '五十万元'), '甲')] })
    const { editor } = page
    const root = editor.state.doc.child(0)
    const clipboard = JSON.stringify({ version: 1, slice: editor.state.doc.slice(0, root.nodeSize).toJSON() })
    editor.view.dispatch(closeHistory(editor.state.tr).delete(0, root.nodeSize))
    page.setSaved({ versionNumber: 2, content: documentOf([PLAN[0], PLAN[1], '工期改为四个月。'], { 0: [replied(on('a', PLAN, 0, '五十万元'), '甲')] }) })
    await page.sync()
    expect(editor.state.doc.childCount).toBe(2)
    expect(commentsOf().threads.value.map(thread => [thread.id, thread.anchor])).toEqual([['a', 'deleted']])

    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.atEnd(editor.state.doc)))
    pasteSlice(editor, clipboard)
    expect(commentsOf().threads.value.map(thread => [thread.id, thread.anchor, thread.replies[0].id])).toEqual([['a', 'current', 'r-甲']])
  })

  it('评论过的文字中间打了字、还没保存就创建副本，副本上的评论也指着现在的字', async () => {
    const { editor, positionOf, type } = await openDocument(PLAN, { 0: [on('a', PLAN, 0, '五十万元')] })
    type('余', positionOf('万元'))
    const resolved = buildBlockMenuContextFromRootBlockId({ editor, rootBlockId: 'b0' })
    if (!resolved.ok) throw new Error(resolved.reason)
    const { context } = resolved
    const duplicate = (await commonProvider.getItems(context)).find(item => item.id === 'duplicate')
    await duplicate?.action?.(context)
    const [first, copy] = commentsOf().threads.value
    expect(copy.id).not.toBe(first.id)
    expect([first.anchor, copy.anchor]).toEqual(['current', 'current'])
    expect([pointed(editor, first.id), pointed(editor, copy.id)]).toEqual(['五十余万元', '五十余万元'])
  })
})

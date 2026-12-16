// @vitest-environment jsdom
import { Editor, Node } from '@tiptap/core'
import Document from '@tiptap/extension-document'
import StarterKit from '@tiptap/starter-kit'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MarkdownAnnotationsSchema, MarkdownImageAttrsSchema } from '@app/schemas'
import { HtmlBlock } from '../../../blocks/HtmlBlock/HtmlBlock'
import { BaseBlock } from '../../../blocks/BaseBlock'
import { ImageBlock } from '../../../blocks/ImageBlock/ImageBlock'
import { RevisionMark } from '../../../extensions/revision/RevisionMark'
import { ClipboardCopyExtension } from '../../../extensions/clipboard/ClipboardCopyExtension'
import { ClipboardListener } from '../../../extensions/clipboard/ClipboardListener'
import { INTERNAL_SLICE_MIME } from '../../../extensions/clipboard/definitions/internalClipboard'
import { getRevisionState } from '../../Revision/store/revisionState'
import { openMarkdownSourceDialog } from '../orchestration/openMarkdownSourceDialog'
import { closeMarkdownSourceDialog, markdownSourceDialogState } from '../store/markdownSourceDialogStore'

vi.mock('@tiptap/vue-3', () => ({ VueNodeViewRenderer: vi.fn(() => vi.fn()) }))
vi.mock('../../../blocks/ImageBlock/ui/ImageBlockView.vue', () => ({ default: {} }))

const FOUND_SRC = 'media://load/asset-image/Zm91bmQ'
const MISSING_SRC = 'media://load/asset-image/bWlzc2luZw'
const IMAGE_PATH = '/Users/me/Library/Application Support/Linnya/images/图一.png'

function createClipboardData(values: Map<string, string>) {
  return {
    setData: (type: string, value: string) => { values.set(type, value) },
    getData: (type: string) => values.get(type) ?? '',
    clearData: () => values.clear(),
    get types() { return [...values.keys()] },
    files: [],
  }
}

class ClipboardTestEvent extends Event {
  readonly values = new Map<string, string>()
  readonly clipboardData = createClipboardData(this.values)
}

const Root = Node.create({
  name: 'rootBlock',
  content: 'baseBlock|imageBlock|htmlBlock',
  addAttributes: () => ({ id: { default: null }, annotations: { default: [] } }),
  parseHTML: () => [{ tag: 'div[data-root]' }],
  renderHTML: () => ['div', { 'data-root': '' }, 0],
})

const annotations = MarkdownAnnotationsSchema.parse([{
  id: 'annotation-1',
  content: '这里要再核对',
  author: '我',
  state: 'confirmed',
  createdAt: '2026-12-06T08:00:00.000Z',
  updatedAt: '2026-12-06T08:00:00.000Z',
  resolvedAt: null,
  replies: [{ id: 'anno-reply-1', content: '已核对', author: '我', createdAt: '2026-12-06T08:01:00.000Z' }],
  meta: { source: 'manual' },
}])

const image = (id: string, src: string, caption: string) => ({
  type: 'imageBlock',
  attrs: MarkdownImageAttrsSchema.parse({ id, src, assetId: null, caption, width: 80, height: 40 }),
})
const paragraph = (content: object[]) => ({ type: 'baseBlock', content })
const text = (value: string, changeType?: 'insert' | 'delete') => ({
  type: 'text',
  text: value,
  ...(changeType ? { marks: [{ type: 'revisionMark', attrs: { revisionId: 'ai-p1-1', changeType, source: 'ai' } }] } : {}),
})

const editors: Editor[] = []
const resolveFiles = vi.fn(async ({ sources }: { sources: string[] }) => ({
  files: sources.map(src => ({ src, path: src === FOUND_SRC ? IMAGE_PATH : null })),
}))

beforeEach(() => {
  setActivePinia(createPinia())
  vi.stubGlobal('ClipboardEvent', ClipboardTestEvent)
  vi.stubGlobal('electronAPI', { 'markdown-images:resolve-files': resolveFiles })
})
afterEach(() => {
  editors.splice(0).forEach(editor => editor.destroy())
  vi.unstubAllGlobals()
  resolveFiles.mockClear()
  closeMarkdownSourceDialog()
})

function createEditor(content: object[]): Editor {
  const editor = new Editor({
    extensions: [
      Document.extend({ content: 'rootBlock+' }),
      StarterKit.configure({ document: false, trailingNode: false }),
      Root, BaseBlock, HtmlBlock, ImageBlock, RevisionMark, ClipboardCopyExtension, ClipboardListener,
    ],
    content: { type: 'doc', content },
  })
  editors.push(editor)
  return editor
}

/** 一篇带待审修订、批注、两张图（一张找不到文件）的文档；修订状态与真实投影一样登记。 */
function createSourceEditor(): Editor {
  const editor = createEditor([
    { type: 'rootBlock', attrs: { id: 'root-1' }, content: [paragraph([text('第一段。')])] },
    {
      type: 'rootBlock',
      attrs: { id: 'root-2', annotations },
      content: [paragraph([text('第二段，'), text('旧说法', 'delete'), text('新说法', 'insert'), text('。')])],
    },
    { type: 'rootBlock', attrs: { id: 'root-3' }, content: [image('image-1', FOUND_SRC, '图一')] },
    { type: 'rootBlock', attrs: { id: 'root-4' }, content: [image('image-2', MISSING_SRC, '丢失')] },
    { type: 'rootBlock', attrs: { id: 'root-5' }, content: [paragraph([text('最后一段。')])] },
  ])
  const baseline = editor.schema.nodeFromJSON({
    type: 'rootBlock', attrs: { id: 'root-2', annotations }, content: [paragraph([text('第二段，旧说法。')])],
  })
  const revision = getRevisionState(editor)
  revision.canonicalPendingSessions.value = {
    'root-2': {
      pendingId: 'p1', revision: 1, projection: 'ready', blockId: 'root-2',
      operation: 'update', revisionId: 'ai-p1-1', createdAt: 1,
    },
  }
  revision.projections.set('root-2', { baseline, projected: rootById(editor, 'root-2') })
  return editor
}

function rootById(editor: Editor, id: string): ProseMirrorNode {
  const found = editor.state.doc.content.content.find(node => node.attrs.id === id)
  if (!found) throw new Error(`测试文档里没有 ${id}`)
  return found
}

function rootPos(editor: Editor, id: string): number {
  let position = -1
  editor.state.doc.forEach((node, offset) => { if (node.attrs.id === id) position = offset })
  return position
}

async function selectAllAndWaitForImageFiles(editor: Editor): Promise<void> {
  editor.commands.selectAll()
  // 选区里出现图片时编辑器会先去问本机路径；等那次请求回来，再像用户一样按复制。
  await vi.waitFor(() => expect(resolveFiles).toHaveBeenCalledTimes(1))
  await Promise.resolve()
}

function copy(editor: Editor): ClipboardTestEvent {
  const event = new ClipboardTestEvent('copy', { cancelable: true })
  editor.view.dom.dispatchEvent(event)
  return event
}

const EXPECTED_MARKDOWN = [
  '第一段。',
  '第二段，新说法。',
  `![图一](<${IMAGE_PATH}>)`,
  '最后一段。',
].join('\n\n')

describe('复制给外部应用与 Linnya 内部粘贴分开', () => {
  it('外部文字按接受修订后的样子写出：删掉的字不带，图片写本机路径，批注和找不到文件的图片不写', async () => {
    const editor = createSourceEditor()
    await selectAllAndWaitForImageFiles(editor)
    expect(resolveFiles).toHaveBeenCalledWith({ sources: [FOUND_SRC, MISSING_SRC] })

    const event = copy(editor)

    expect(event.defaultPrevented).toBe(true)
    expect(event.values.get('text/plain')).toBe(EXPECTED_MARKDOWN)
    expect(event.values.get('text/markdown')).toBe(EXPECTED_MARKDOWN)
    const html = event.values.get('text/html') ?? ''
    expect(html).toContain('<img src="/Users/me/Library/Application%20Support/Linnya/images/')
    expect(html).toContain('alt="图一"')
    expect(html).toContain('第二段，新说法。')
    for (const leaked of ['旧说法', '这里要再核对', '丢失', 'media://'])
      expect(`${html}\n${event.values.get('text/plain')}`).not.toContain(leaked)
  })

  it('粘回 Linnya 时原样还原图片和批注：图片、批注换新编号，修订已接受，不出现批注的原始文字', async () => {
    const source = createSourceEditor()
    await selectAllAndWaitForImageFiles(source)
    const copied = copy(source)
    const target = createEditor([{ type: 'rootBlock', attrs: { id: 'target-1' }, content: [paragraph([text('目标')])] }])
    target.commands.setTextSelection(target.state.doc.content.size - 1)

    const paste = new ClipboardTestEvent('paste', { cancelable: true })
    for (const [type, value] of copied.values) paste.values.set(type, value)
    target.view.dom.dispatchEvent(paste)

    expect(paste.defaultPrevented).toBe(true)
    const pasted: ProseMirrorNode[] = []
    target.state.doc.forEach(node => pasted.push(node))
    expect(pasted.map(node => node.firstChild?.type.name)).toEqual(['baseBlock', 'baseBlock', 'baseBlock', 'imageBlock', 'imageBlock', 'baseBlock'])
    expect(target.state.doc.textContent).toBe('目标第一段。第二段，新说法。最后一段。')
    let revisionMarks = 0
    target.state.doc.descendants(node => { if (node.marks.some(mark => mark.type.name === 'revisionMark')) revisionMarks += 1 })
    expect(revisionMarks).toBe(0)

    // 找不到文件的图片对外不写，内部仍原样带着，图片地址不变、编号换新。
    const images = pasted.slice(3, 5).map(node => node.firstChild?.attrs)
    expect(images.map(attrs => attrs?.src)).toEqual([FOUND_SRC, MISSING_SRC])
    expect(images.map(attrs => attrs?.id)).not.toContain('image-1')
    expect(images.map(attrs => attrs?.id)).not.toContain('image-2')

    const [pastedAnnotation] = MarkdownAnnotationsSchema.parse(pasted[2].attrs.annotations)
    expect(pastedAnnotation).toMatchObject({ content: '这里要再核对', replies: [{ content: '已核对' }] })
    expect(pastedAnnotation.id).not.toBe('annotation-1')
    expect(pastedAnnotation.replies[0].id).not.toBe('anno-reply-1')
  })

  it('复制后应用升级、内部内容还原不了时照常走外部 HTML 粘贴', () => {
    const target = createEditor([{ type: 'rootBlock', attrs: { id: 'target-1' }, content: [paragraph([text('目标')])] }])
    target.commands.setTextSelection(target.state.doc.content.size - 1)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const paste = new ClipboardTestEvent('paste', { cancelable: true })
    paste.values.set(INTERNAL_SLICE_MIME, JSON.stringify({ version: 1, slice: { content: [{ type: 'notInThisVersion' }] } }))
    paste.values.set('text/html', '<p>外部段落</p>')
    target.view.dom.dispatchEvent(paste)

    expect(warn).toHaveBeenCalled()
    expect(target.state.doc.textContent).toContain('外部段落')
    warn.mockRestore()
  })

  it('“查看 Markdown 原文”与复制得到同一段文字，并逐项说明不一样的地方', async () => {
    const editor = createSourceEditor()
    await selectAllAndWaitForImageFiles(editor)
    const copied = copy(editor)

    await openMarkdownSourceDialog(editor, rootPos(editor, 'root-1'), rootById(editor, 'root-1'))

    expect(markdownSourceDialogState.visible).toBe(true)
    expect(markdownSourceDialogState.markdown).toBe(copied.values.get('text/plain'))
    expect(markdownSourceDialogState.summary).toEqual({ blocks: 5, pendingBlocks: 1, images: 1, missingImages: 1, annotations: 1 })
  })

  it('只看一块时不受选区以外内容影响', async () => {
    const editor = createSourceEditor()
    editor.commands.setTextSelection(1)

    await openMarkdownSourceDialog(editor, rootPos(editor, 'root-2'), rootById(editor, 'root-2'))

    expect(markdownSourceDialogState.markdown).toBe('第二段，新说法。')
    expect(markdownSourceDialogState.summary).toEqual({ blocks: 1, pendingBlocks: 1, images: 0, missingImages: 0, annotations: 1 })
  })
})

it('HTML 块对外写出原始 Markdown 和净化后的 HTML，内部粘回保留源码', () => {
  const source = '<div>\n<style>body{opacity:0}</style><img src="https://example.org" alt="图">\n</div>  '
  const editor = createEditor([{ type: 'rootBlock', attrs: { id: 'html' }, content: [{ type: 'htmlBlock', attrs: { source } }] }])
  editor.commands.setNodeSelection(1)
  const copied = copy(editor)
  expect(copied.values.get('text/markdown')).toBe(source)
  expect(copied.values.get('text/html')).toContain('图')
  expect(copied.values.get('text/html')).not.toMatch(/example.org|opacity/)
  const target = createEditor([{ type: 'rootBlock', attrs: { id: 'target' }, content: [paragraph([text('目标')])] }])
  target.commands.setTextSelection(4)
  const paste = new ClipboardTestEvent('paste', { cancelable: true })
  for (const [type, value] of copied.values) paste.values.set(type, value)
  target.view.dom.dispatchEvent(paste)
  expect(target.state.doc.lastChild?.firstChild?.attrs.source).toBe(source)
})

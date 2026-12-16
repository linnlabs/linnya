// @vitest-environment jsdom
import { Editor as CoreEditor } from '@tiptap/core'
import { Editor } from '@tiptap/vue-3'
import { createPinia, setActivePinia } from 'pinia'
import { ref } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import { parseMarkdownToBlocksInNode } from 'src/domains/markdown'
import { createMarkdownSerializer } from '../../../../shared/utils/markdownSerializer'
import { getAllExtensions } from '../../core/extensionRegistry'
import { blockEventsToDocJson } from '../../services/markdownRuntime'
import { findMatchesInDoc } from '../../features/FindReplace/plugin/findReplacePlugin'
import { prepareMarkdownHtmlForPdf } from '../../features/document-export'
import { useRevisionStore } from '../../features/Revision/useRevisionStore'
import { historyExtensions } from '../../features/BlockHistory/utils/historyExtensions'
import { buildBlockMenuContextFromRootBlockId } from '../../features/blockActionMenu/functions/buildBlockMenuContextFromRootBlockId'
import { htmlBlockMenuProvider } from './menu/htmlBlockMenuProvider'
import { flushHtmlSourceDraft } from './htmlSourceDraft'
import { commitHtmlBlockSource, readHtmlBlockSource } from '.'

vi.hoisted(() => Object.defineProperty(window, 'electronAPI', { configurable: true, value: {} }))
vi.mock('@/shared/ipc/workspaceGateway', () => ({ workspaceGateway: {} }))
vi.mock('@/shared/services/markdownService', () => ({
  parseMarkdown: vi.fn(), parseMarkdownToBlocksByStreaming: (text: string) => parseMarkdownToBlocksInNode(text),
}))

const editors: Editor[] = []
const source = '<details open>\r\n  <summary>步骤</summary>\r\n  <img src="https://example.org" alt="示例">\r\n</details>  '
async function createEditor(input: string) {
  setActivePinia(createPinia())
  const editor = new Editor({ extensions: getAllExtensions({ layoutManagerInstance: ref(null), findReplaceStore: null }) })
  editors.push(editor)
  const doc = blockEventsToDocJson(await parseMarkdownToBlocksInNode(input), editor.schema)
  if (!doc) throw new Error('测试文档为空')
  editor.commands.setContent(editor.schema.nodeFromJSON(doc))
  return editor
}
afterEach(() => { editors.splice(0).forEach(editor => editor.destroy()) })

it('生产编辑器保留源码，按整块查找，修改与拆块分别只需一次撤销，历史只读', async () => {
  const editor = await createEditor(source)
  const id = editor.state.doc.firstChild?.attrs.id
  const original = editor.getJSON()
  const serialize = () => createMarkdownSerializer().serialize(editor.state.doc)
  expect(serialize()).toBe(source)
  expect(readHtmlBlockSource(editor, id)).toBe(source)
  expect(editor.getHTML()).toContain('<summary>步骤</summary>')
  expect(editor.getHTML()).not.toContain('example.org')
  expect(findMatchesInDoc(editor.state.doc, '步骤')).toMatchObject([{ replaceable: false }])
  const replacement = '<table>\n<tr><td>修订</td></tr>\n</table>'
  expect(await commitHtmlBlockSource(editor, id, replacement)).toBe(true)
  expect(readHtmlBlockSource(editor, id)).toBe(replacement)
  expect(await commitHtmlBlockSource(editor, id, `${replacement}\n\n# 说明\n\n补充`)).toBe(true)
  expect(editor.state.doc.childCount).toBe(3)
  expect(editor.commands.undo()).toBe(true)
  expect(serialize()).toBe(replacement)
  expect(editor.commands.undo()).toBe(true)
  expect(editor.getJSON()).toEqual(original)
  const history = new Editor({ extensions: historyExtensions, content: original, editable: false })
  editors.push(history)
  expect(history.getHTML()).toContain('<summary>步骤</summary>')
  expect(readHtmlBlockSource(history, id)).toBeNull()
  expect((await menu(history)).items).toHaveLength(0)
})

it('深层列表续行在本地编辑和单块审阅中保留原文，不降为缩进代码', async () => {
  const html = '    <div>\n      内容\n    </div>  '
  const editor = await createEditor(`- 外层\n  - 内层\n\n${html}`)
  const id = editor.state.doc.lastChild?.attrs.id
  const edited = html.replace('内容', '修改')
  expect(await commitHtmlBlockSource(editor, id, edited)).toBe(true)
  expect(readHtmlBlockSource(editor, id)).toBe(edited)
  expect(editor.commands.undo()).toBe(true)
  const revision = useRevisionStore(editor)
  await revision.installPendingSnapshot([{
    id: 'proposal', revision: 1, blockId: id, source: 'ai', operation: 'update',
    newMarkdown: edited, metaJson: JSON.stringify({ operation: 'update', blockType: 'html' }), createdAt: 1, updatedAt: 1,
  }])
  expect(editor.state.doc.lastChild?.firstChild?.attrs.source).toBe(edited)
  expect(revision.readBaseline().lastChild?.firstChild?.attrs.source).toBe(html)
})

it('打印快照保留折叠内容与图片替代文字，不向打印页传入原始资源', async () => {
  const editor = await createEditor(source)
  const snapshot = await prepareMarkdownHtmlForPdf(editor.getHTML())
  const printed = new DOMParser().parseFromString(snapshot, 'text/html')
  expect(printed.querySelector('details[open] summary')?.textContent).toBe('步骤')
  expect(printed.body.textContent).toContain('示例')
  expect(snapshot).not.toContain('example.org')
  expect(createMarkdownSerializer().serialize(editor.state.doc)).toBe(source)
})

it.each(['普通段落', '## 小节', '| 项目 |\n| --- |\n| 数据 |'])('从 HTML 改为 %s 时整块替换，拒绝用的基线保留原文', async target => {
  const editor = await createEditor(source)
  const id = editor.state.doc.firstChild?.attrs.id
  const revision = useRevisionStore(editor)
  await revision.installPendingSnapshot([{
    id: 'proposal', revision: 1, blockId: id, source: 'ai', operation: 'update',
    newMarkdown: target, metaJson: JSON.stringify({ operation: 'update' }), createdAt: 1, updatedAt: 1,
  }])
  expect(revision.getCanonicalSession(id)).toMatchObject({ projection: 'ready', diffStats: { insertCount: 1, deleteCount: 1 } })
  expect(editor.state.doc.textContent).toBe((await createEditor(target)).state.doc.textContent)
  expect(revision.readBaseline().firstChild?.firstChild?.attrs.source).toBe(source)
})

it.each(['insert', 'update', 'delete'] as const)('待审 %s 整块投影，不开放源码入口', async operation => {
  const editor = await createEditor(operation === 'insert' ? '占位' : source)
  const id = editor.state.doc.firstChild?.attrs.id
  if (operation === 'insert') editor.commands.deleteRange({ from: 2, to: 4 })
  const revision = useRevisionStore(editor)
  const target = '<div>\n  [@Abc234]\n</div>  '
  await revision.installPendingSnapshot([{
    id: 'proposal', revision: 1, blockId: id, source: 'ai', operation,
    newMarkdown: operation === 'delete' ? '' : target, metaJson: JSON.stringify({ operation }), createdAt: 1, updatedAt: 1,
  }])
  expect(revision.getCanonicalSession(id)).toMatchObject({ projection: 'ready', diffStats: {
    insertCount: operation === 'delete' ? 0 : 1, deleteCount: operation === 'insert' ? 0 : 1,
  } })
  expect(editor.state.doc.firstChild?.firstChild?.attrs.source).toBe(operation === 'delete' ? source : target)
  expect(readHtmlBlockSource(editor, id)).toBeNull()
  expect((await menu(editor)).items).toHaveLength(0)
  expect(await commitHtmlBlockSource(editor, id, '不可写')).toBe(false)
  if (operation !== 'insert') expect(revision.readBaseline().firstChild?.firstChild?.attrs.source).toBe(source)
})

async function menu(editor: Editor) {
  const rootBlockId = editor.state.doc.firstChild?.attrs.id
  const result = buildBlockMenuContextFromRootBlockId({ editor, rootBlockId })
  if (!result.ok) throw new Error(result.reason)
  return { context: result.context, items: await htmlBlockMenuProvider.getItems(result.context) }
}

async function openSource(editor: Editor) {
  const { context, items } = await menu(editor)
  await items.find(item => item.id === 'html-edit-source')?.action?.(context)
  const dom = editor.view.dom.querySelector('.html-source-editor .ProseMirror')
  if (!dom || !('editor' in dom) || !(dom.editor instanceof CoreEditor)) throw new Error('未进入 HTML 源码框')
  return dom.editor
}

it('空块可从菜单编辑，未改时不写正文，组字期间 Esc 不提交，离开时等候同一次提交', async () => {
  const editor = await createEditor('<style>body { display: none }</style>')
  expect(editor.view.dom.textContent).toContain('HTML 内容，无可显示部分')
  const original = editor.state.doc
  await openSource(editor)
  expect(await flushHtmlSourceDraft(editor)).toBe(true)
  expect(editor.state.doc).toBe(original)
  const inner = await openSource(editor)
  const { dom } = inner.view
  const content = '<div>修改</div>\n\n# 新标题'
  inner.view.dispatch(inner.state.tr.insertText(content, 1, inner.state.doc.content.size - 1))
  dom.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
  const escape = () => dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  escape()
  dom.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
  await Promise.resolve()
  expect(inner.isDestroyed).toBe(false)
  expect(editor.state.doc).toBe(original)
  escape()
  expect(await flushHtmlSourceDraft(editor)).toBe(true)
  expect(inner.isDestroyed).toBe(true)
  expect(createMarkdownSerializer().serialize(editor.state.doc)).toBe(content)
  expect(editor.commands.undo()).toBe(true)
  expect(editor.state.doc.eq(original)).toBe(true)
})

it('解析失败保留草稿，可修正后再提交，外部替换原块时拒绝覆盖', async () => {
  const editor = await createEditor(source)
  const id = editor.state.doc.firstChild?.attrs.id
  const inner = await openSource(editor)
  const type = (text: string) => inner.view.dispatch(inner.state.tr.insertText(text, 1, inner.state.doc.content.size - 1))
  type('![远程](https://example.org/image.png)')
  expect(await flushHtmlSourceDraft(editor)).toBe(false)
  expect(inner.state.doc.textContent).toContain('https://example.org/image.png')
  expect(editor.view.dom.querySelector('[role=alert]')?.textContent).toContain('图片')
  type('<div>草稿</div>')
  const concurrent = '<div>外部更新</div>'
  expect(await commitHtmlBlockSource(editor, id, concurrent)).toBe(true)
  expect(await flushHtmlSourceDraft(editor)).toBe(false)
  expect(readHtmlBlockSource(editor, id)).toBe(concurrent)
  expect(editor.view.dom.querySelector('.html-source-editor')?.textContent).toContain('草稿')
  expect(editor.view.dom.querySelector('[role=alert]')?.textContent).toContain('原块已更改')
  editor.view.dom.querySelector<HTMLButtonElement>('[role=alert] button')?.click()
  expect(inner.isDestroyed).toBe(true)
  expect(readHtmlBlockSource(editor, id)).toBe(concurrent)
})

// @vitest-environment jsdom

import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { DOMParser as ProseMirrorDOMParser, Slice } from '@tiptap/pm/model'
import { NodeSelection } from '@tiptap/pm/state'
import { afterEach, describe, expect, it, vi } from 'vitest'
import InlineLatexNode from './InlineLatexNode'

// 屏蔽 KaTeX/Vue 视图依赖，聚焦行内公式节点的 ProseMirror schema 序列化与解析行为。
vi.mock('@tiptap/vue-3', () => ({
  VueNodeViewRenderer: () => () => {
    const dom = document.createElement('span')
    return { dom }
  },
}))

vi.mock('./ui/InlineLatexView.vue', () => ({ default: {} }))

let editor: Editor | null = null

afterEach(() => {
  editor?.destroy()
  editor = null
})

function createTestEditor(content: Record<string, unknown>): Editor {
  const host = document.createElement('div')
  document.body.appendChild(host)
  editor = new Editor({
    element: host,
    extensions: [StarterKit, InlineLatexNode],
    content,
  })
  return editor
}

function collectInlineLatexNodes(instance: Editor): Array<{ id: string | null; latexSource: string }> {
  const found: Array<{ id: string | null; latexSource: string }> = []
  instance.state.doc.descendants(node => {
    if (node.type.name === 'inlineLatex') {
      found.push({
        id: (node.attrs.id as string | null) ?? null,
        latexSource: String(node.attrs.latexSource ?? ''),
      })
    }
  })
  return found
}

function findInlineLatexPos(instance: Editor): number {
  let foundPos = -1
  instance.state.doc.descendants((node, pos) => {
    if (node.type.name === 'inlineLatex' && foundPos === -1) {
      foundPos = pos
      return false
    }
    return true
  })
  return foundPos
}

describe('行内公式节点序列化、拖动与复制粘贴', () => {
  it('拖动行内公式后文档内容完整且无序列化异常，撤销可恢复原位置', () => {
    const instance = createTestEditor({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: '前文 ' },
            { type: 'inlineLatex', attrs: { id: 'formula-drag-1', latexSource: 'a+b' } },
            { type: 'text', text: ' 后文' },
          ],
        },
      ],
    })

    const initialPos = findInlineLatexPos(instance)
    expect(initialPos).toBeGreaterThan(0)

    // ProseMirror 在原生 dragstart 时会调用 view.serializeForClipboard(slice)；
    // leaf 节点若在 renderHTML 中误带内容洞 0，此处会直接抛出 RangeError。
    const selectTr = instance.state.tr.setSelection(NodeSelection.create(instance.state.doc, initialPos))
    instance.view.dispatch(selectTr)

    const slice = instance.state.selection.content()
    const serialized = instance.view.serializeForClipboard(slice)
    expect(serialized.dom.querySelector('span[data-type="inlineLatex"]')).not.toBeNull()
    expect(serialized.dom.querySelector('span[data-type="inlineLatex"]')?.getAttribute('data-latex-source')).toBe('a+b')

    // 模拟将拖出的行内公式落点移到段落末尾（与 ProseMirror drop 事务等价：插入再移除原位），再执行撤销。
    const parsedSlice = ProseMirrorDOMParser.fromSchema(instance.schema).parseSlice(serialized.dom)
    const paragraphEnd = instance.state.doc.content.size - 1
    const moveTr = instance.state.tr
      .replace(paragraphEnd, paragraphEnd, parsedSlice)
      .delete(initialPos, initialPos + 1)
    instance.view.dispatch(moveTr)

    const movedPos = findInlineLatexPos(instance)
    expect(movedPos).toBeGreaterThan(initialPos)
    expect(collectInlineLatexNodes(instance)).toEqual([
      { id: 'formula-drag-1', latexSource: 'a+b' },
    ])
    expect(instance.state.doc.textContent).toBe('前文  后文')

    expect(instance.commands.undo()).toBe(true)
    expect(findInlineLatexPos(instance)).toBe(initialPos)
    expect(collectInlineLatexNodes(instance)).toEqual([
      { id: 'formula-drag-1', latexSource: 'a+b' },
    ])
  })

  it('复制粘贴行内公式（含无预设 id 的公式）保留公式内容并可撤销', () => {
    const instance = createTestEditor({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'inlineLatex', attrs: { id: null, latexSource: 'E=mc^2' } },
          ],
        },
      ],
    })

    const formulaPos = findInlineLatexPos(instance)
    const selectTr = instance.state.tr.setSelection(NodeSelection.create(instance.state.doc, formulaPos))
    instance.view.dispatch(selectTr)

    const serialized = instance.view.serializeForClipboard(instance.state.selection.content())
    const pastedSlice: Slice = ProseMirrorDOMParser.fromSchema(instance.schema).parseSlice(serialized.dom)

    const insertPos = instance.state.doc.content.size - 1
    instance.view.dispatch(instance.state.tr.replace(insertPos, insertPos, pastedSlice))

    const formulasAfterPaste = collectInlineLatexNodes(instance)
    expect(formulasAfterPaste).toHaveLength(2)
    expect(formulasAfterPaste.map(item => item.latexSource)).toEqual(['E=mc^2', 'E=mc^2'])
    expect(formulasAfterPaste[1]?.id).toBeTruthy()

    expect(instance.commands.undo()).toBe(true)
    expect(collectInlineLatexNodes(instance)).toHaveLength(1)
  })
})

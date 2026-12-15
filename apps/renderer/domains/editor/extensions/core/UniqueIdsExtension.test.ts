// @vitest-environment jsdom

import { Editor, Node as TiptapNode } from '@tiptap/core'
import Document from '@tiptap/extension-document'
import Text from '@tiptap/extension-text'
import { DOMParser as ProseMirrorDOMParser, Fragment, Slice } from '@tiptap/pm/model'
import { NodeSelection } from '@tiptap/pm/state'
import { afterEach, describe, expect, it, vi } from 'vitest'
import InlineLatexNode from '../../blocks/LatexBlock/InlineLatexNode'
import { NodeFinder } from '../position/NodeFinder'
import { UniqueIdsExtension } from './UniqueIdsExtension'

vi.mock('@tiptap/vue-3', () => ({
  VueNodeViewRenderer: () => () => ({ dom: document.createElement('span') }),
}))
vi.mock('../../blocks/LatexBlock/ui/InlineLatexView.vue', () => ({ default: {} }))

const TestDoc = Document.extend({ content: 'rootBlock+' })
const TestRootBlock = TiptapNode.create({
  name: 'rootBlock',
  group: 'block',
  content: 'baseBlock|latexBlock|chartBlock|imageBlock|table',
  addAttributes: () => ({ id: { default: null, renderHTML: attrs => ({ 'data-id': attrs.id }) } }),
  parseHTML: () => [{ tag: 'div[data-root]' }],
  renderHTML: ({ HTMLAttributes }) => ['div', { ...HTMLAttributes, 'data-root': '' }, 0],
})
const TestBaseBlock = TiptapNode.create({
  name: 'baseBlock',
  group: 'block',
  content: 'inline*',
  addAttributes: () => ({ id: { default: null, renderHTML: attrs => ({ 'data-block-id': attrs.id }) } }),
  parseHTML: () => [{ tag: 'p' }],
  renderHTML: ({ HTMLAttributes }) => ['p', HTMLAttributes, 0],
})
const TestLatexBlock = TiptapNode.create({
  name: 'latexBlock',
  group: 'block',
  atom: true,
  addAttributes: () => ({
    id: { default: null, renderHTML: attrs => ({ 'data-id': attrs.id }) },
    latexSource: { default: '' },
  }),
  parseHTML: () => [{ tag: 'div[data-type="latexBlock"]' }],
  renderHTML: ({ HTMLAttributes }) => ['div', { ...HTMLAttributes, 'data-type': 'latexBlock' }],
})
const TestChartBlock = TiptapNode.create({
  name: 'chartBlock',
  group: 'block',
  atom: true,
  addAttributes: () => ({ id: { default: null, renderHTML: attrs => ({ 'data-id': attrs.id }) } }),
  parseHTML: () => [{ tag: 'figure[data-type="chartBlock"]' }],
  renderHTML: ({ HTMLAttributes }) => ['figure', { ...HTMLAttributes, 'data-type': 'chartBlock' }],
})
const TestImageBlock = TiptapNode.create({
  name: 'imageBlock',
  group: 'block',
  atom: true,
  addAttributes: () => ({ id: { default: null, renderHTML: attrs => ({ 'data-block-id': attrs.id }) } }),
  parseHTML: () => [{ tag: 'figure[data-type="imageBlock"]' }],
  renderHTML: ({ HTMLAttributes }) => ['figure', { ...HTMLAttributes, 'data-type': 'imageBlock' }],
})
const TestTable = TiptapNode.create({
  name: 'table',
  group: 'block',
  content: 'tableRow+',
  addAttributes: () => ({ id: { default: null, renderHTML: attrs => ({ 'data-block-id': attrs.id }) } }),
  parseHTML: () => [{ tag: 'table' }],
  renderHTML: ({ HTMLAttributes }) => ['table', HTMLAttributes, ['tbody', 0]],
})
const TestTableRow = TiptapNode.create({
  name: 'tableRow',
  content: 'tableCell+',
  parseHTML: () => [{ tag: 'tr' }],
  renderHTML: () => ['tr', 0],
})
const TestTableCell = TiptapNode.create({
  name: 'tableCell',
  content: 'tableCellContentBlock+',
  parseHTML: () => [{ tag: 'td' }],
  renderHTML: () => ['td', 0],
})
const TestTableCellContentBlock = TiptapNode.create({
  name: 'tableCellContentBlock',
  group: 'block',
  content: 'inline*',
  addAttributes: () => ({ id: { default: null, renderHTML: attrs => ({ 'data-block-id': attrs.id }) } }),
  parseHTML: () => [{ tag: 'div[data-cell-content]' }],
  renderHTML: ({ HTMLAttributes }) => ['div', { ...HTMLAttributes, 'data-cell-content': '' }, 0],
})

const editors: Editor[] = []
afterEach(() => {
  editors.splice(0).forEach(instance => instance.destroy())
})

function createEditor(content: Record<string, unknown>): Editor {
  const host = document.createElement('div')
  document.body.append(host)
  const instance = new Editor({
    element: host,
    extensions: [
      TestDoc,
      Text,
      TestRootBlock,
      TestBaseBlock,
      TestLatexBlock,
      TestChartBlock,
      TestImageBlock,
      TestTable,
      TestTableRow,
      TestTableCell,
      TestTableCellContentBlock,
      InlineLatexNode,
      UniqueIdsExtension,
    ],
    content,
  })
  editors.push(instance)
  return instance
}

function collectIdsByType(instance: Editor, typeName: string): string[] {
  const ids: string[] = []
  instance.state.doc.descendants(node => {
    if (node.type.name === typeName) ids.push(String(node.attrs.id ?? ''))
  })
  return ids
}

function runTransformPasted(instance: Editor, slice: Slice): Slice {
  let result = slice
  instance.view.someProp('transformPasted', transform => {
    result = transform(result, instance.view, false)
  })
  return result
}

describe('UniqueIdsExtension 粘贴与去重身份管理', () => {
  it('同文档复制粘贴行内公式（含粘到原公式之前）为副本分配新 ID 且保留原公式身份', () => {
    const instance = createEditor({
      type: 'doc',
      content: [
        {
          type: 'rootBlock',
          attrs: { id: 'root-1' },
          content: [
            {
              type: 'baseBlock',
              attrs: { id: 'base-1' },
              content: [
                { type: 'text', text: '前文 ' },
                { type: 'inlineLatex', attrs: { id: 'formula-origin', latexSource: 'a+b' } },
                { type: 'text', text: ' 后文' },
              ],
            },
          ],
        },
      ],
    })

    const finder = new NodeFinder(instance)
    const origin = finder.findNodeById('formula-origin')
    expect(origin).not.toBeNull()

    instance.view.dispatch(
      instance.state.tr.setSelection(NodeSelection.create(instance.state.doc, origin!.pos)),
    )
    const serialized = instance.view.serializeForClipboard(instance.state.selection.content())
    const parsedSlice = ProseMirrorDOMParser.fromSchema(instance.schema).parseSlice(serialized.dom)
    const pastedSlice = runTransformPasted(instance, parsedSlice)

    // 粘贴到原公式之前（段落起始位置 2）。
    instance.view.dispatch(instance.state.tr.replace(2, 2, pastedSlice))

    const formulaIds = collectIdsByType(instance, 'inlineLatex')
    expect(formulaIds).toHaveLength(2)
    expect(new Set(formulaIds).size).toBe(2)
    // 原公式仍保留原 ID 且位于副本之后，NodeFinder 可精确定位各自节点。
    expect(formulaIds[1]).toBe('formula-origin')
    expect(formulaIds[0]).not.toBe('formula-origin')
    const foundCopy = finder.findNodeById(formulaIds[0]!)
    const foundOrigin = finder.findNodeById('formula-origin')
    expect(foundCopy?.pos).toBeLessThan(foundOrigin!.pos)
  })

  it('直接插入含重复 ID 的行内公式或表格单元格内容块时由 appendTransaction 去重', () => {
    const instance = createEditor({
      type: 'doc',
      content: [
        {
          type: 'rootBlock',
          attrs: { id: 'root-p' },
          content: [
            {
              type: 'baseBlock',
              attrs: { id: 'base-p' },
              content: [
                { type: 'inlineLatex', attrs: { id: 'formula-dup', latexSource: 'x^2' } },
              ],
            },
          ],
        },
        {
          type: 'rootBlock',
          attrs: { id: 'root-t' },
          content: [
            {
              type: 'table',
              attrs: { id: 'table-1' },
              content: [
                {
                  type: 'tableRow',
                  content: [
                    {
                      type: 'tableCell',
                      content: [
                        {
                          type: 'tableCellContentBlock',
                          attrs: { id: 'cell-1' },
                          content: [
                            { type: 'inlineLatex', attrs: { id: 'cell-formula-1', latexSource: 'y' } },
                          ],
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    })

    // 绕过 transformPasted，直接插入原节点副本（模拟命令插入或外部 JSON 拼接）。
    const dupFormula = instance.schema.nodes.inlineLatex.create({ id: 'formula-dup', latexSource: 'x^2' })
    instance.view.dispatch(instance.state.tr.insert(3, dupFormula))

    const tableRoot = instance.state.doc.child(1)
    instance.view.dispatch(instance.state.tr.insert(instance.state.doc.content.size, tableRoot))

    const formulaIds = collectIdsByType(instance, 'inlineLatex')
    expect(formulaIds).toHaveLength(4)
    expect(new Set(formulaIds).size).toBe(4)

    const cellIds = collectIdsByType(instance, 'tableCellContentBlock')
    expect(cellIds).toHaveLength(2)
    expect(new Set(cellIds).size).toBe(2)

    const tableIds = collectIdsByType(instance, 'table')
    expect(tableIds).toHaveLength(2)
    expect(new Set(tableIds).size).toBe(2)
  })

  it('同文档粘贴公式块、图表块与图片块到原块之前时保留原块身份并为副本分配新 ID', () => {
    const instance = createEditor({
      type: 'doc',
      content: [
        {
          type: 'rootBlock',
          attrs: { id: 'root-latex' },
          content: [{ type: 'latexBlock', attrs: { id: 'latex-origin', latexSource: 'E=mc^2' } }],
        },
        {
          type: 'rootBlock',
          attrs: { id: 'root-chart' },
          content: [{ type: 'chartBlock', attrs: { id: 'chart-origin' } }],
        },
        {
          type: 'rootBlock',
          attrs: { id: 'root-image' },
          content: [{ type: 'imageBlock', attrs: { id: 'image-origin' } }],
        },
      ],
    })

    const copiedSlice = new Slice(Fragment.from(instance.state.doc.content), 0, 0)
    const pastedSlice = runTransformPasted(instance, copiedSlice)
    instance.view.dispatch(instance.state.tr.insert(0, pastedSlice.content))

    const latexIds = collectIdsByType(instance, 'latexBlock')
    const chartIds = collectIdsByType(instance, 'chartBlock')
    const imageIds = collectIdsByType(instance, 'imageBlock')
    const rootIds = collectIdsByType(instance, 'rootBlock')

    expect(new Set(latexIds).size).toBe(2)
    expect(latexIds[1]).toBe('latex-origin')
    expect(new Set(chartIds).size).toBe(2)
    expect(chartIds[1]).toBe('chart-origin')
    expect(new Set(imageIds).size).toBe(2)
    expect(imageIds[1]).toBe('image-origin')
    expect(new Set(rootIds).size).toBe(6)
    expect(rootIds.slice(3)).toEqual(['root-latex', 'root-chart', 'root-image'])
  })

  it('同编辑器拖动移动行内公式时保留原节点 ID', () => {
    const instance = createEditor({
      type: 'doc',
      content: [
        {
          type: 'rootBlock',
          attrs: { id: 'root-drag' },
          content: [
            {
              type: 'baseBlock',
              attrs: { id: 'base-drag' },
              content: [
                { type: 'inlineLatex', attrs: { id: 'formula-move', latexSource: 'a+b' } },
              ],
            },
          ],
        },
      ],
    })

    const slice = new Slice(
      Fragment.from(instance.schema.nodes.inlineLatex.create({ id: 'formula-move', latexSource: 'a+b' })),
      0,
      0,
    )
    instance.view.dragging = { slice, move: true }
    const transformed = runTransformPasted(instance, slice)
    instance.view.dragging = null

    expect(transformed.content.firstChild?.attrs.id).toBe('formula-move')
  })

  it('剪切一段再粘贴到别处时保留编号，指向这一段的引用不会断；再粘贴一次才为副本换新编号', () => {
    const paragraph = (rootId: string, baseId: string, formulaId: string) => ({
      type: 'rootBlock',
      attrs: { id: rootId },
      content: [{
        type: 'baseBlock',
        attrs: { id: baseId },
        content: [{ type: 'inlineLatex', attrs: { id: formulaId, latexSource: 'a+b' } }],
      }],
    })
    const instance = createEditor({
      type: 'doc',
      content: [paragraph('root-cut', 'base-cut', 'formula-cut'), paragraph('root-stay', 'base-stay', 'formula-stay')],
    })
    const first = instance.state.doc.child(0)
    const slice = new Slice(Fragment.from(first), 0, 0)
    instance.view.dispatch(instance.state.tr.delete(0, first.nodeSize))

    const pasteAtEnd = () => {
      const pasted = runTransformPasted(instance, slice)
      instance.view.dispatch(instance.state.tr.insert(instance.state.doc.content.size, pasted.content))
    }
    pasteAtEnd()
    expect(collectIdsByType(instance, 'rootBlock')).toEqual(['root-stay', 'root-cut'])
    expect(collectIdsByType(instance, 'inlineLatex')).toEqual(['formula-stay', 'formula-cut'])

    pasteAtEnd()
    const rootIds = collectIdsByType(instance, 'rootBlock')
    expect(rootIds.slice(0, 2)).toEqual(['root-stay', 'root-cut'])
    expect(new Set(rootIds).size).toBe(3)
    expect(new Set(collectIdsByType(instance, 'inlineLatex')).size).toBe(3)
  })
})

import type { JSONContent } from '@tiptap/core'
import { AllSelection, EditorState, NodeSelection, TextSelection } from '@tiptap/pm/state'
import { describe, expect, it } from 'vitest'
import { workspaceMarkdownSchemaLite as schema } from 'src/domains/markdown'
import { resolveAnnotationTarget } from './resolveAnnotationTarget'

const text = (value: string): JSONContent => ({ type: 'text', text: value })
const cell = (value: string): JSONContent => ({ type: 'tableCell', content: [{ type: 'tableCellContentBlock', content: [text(value)] }] })

/** 一篇各种块都有的文档，用正文里的字找位置。 */
function open(...blocks: JSONContent[]) {
  const doc = schema.nodeFromJSON({
    type: 'doc',
    content: blocks.map((block, index) => ({ type: 'rootBlock', attrs: { id: `b${index}`, annotations: [] }, content: [block] })),
  })
  const state = EditorState.create({ doc })
  const at = (value: string): number => {
    let found = -1
    doc.descendants((node, position) => { if (found < 0 && node.isText && node.text!.includes(value)) found = position + node.text!.indexOf(value) })
    if (found < 0) throw new Error(`正文里没有：${value}`)
    return found
  }
  const typeAt = (type: string): number => {
    let found = -1
    doc.descendants((node, position) => { if (found < 0 && node.type.name === type) found = position })
    return found
  }
  const target = (selection: EditorState['selection']) => {
    const resolved = resolveAnnotationTarget(state.apply(state.tr.setSelection(selection)))
    return resolved && [resolved.blockId, resolved.quote?.text ?? null, resolved.quote?.end?.text ?? null]
  }
  return { doc, at, typeAt, target, between: (from: number, to: number) => target(TextSelection.create(doc, from, to)) }
}
const paragraph = (...content: JSONContent[]): JSONContent => ({ type: 'baseBlock', content })

describe('选区要批注哪里', () => {
  it('收掉两头的空白；停在段尾、段首的一头收到有字的那一段；跨段挂在第一段', () => {
    const { at, between, target, doc } = open(
      paragraph(text('第一段  重点 ')), paragraph(), paragraph(text('第二段')), paragraph(text('第三段')),
    )
    expect(between(at('重点') - 2, at('重点') + 3)).toEqual(['b0', '重点', null])
    // 从第一段段尾拖到第三段段首，实际只选中了第二段。
    expect(between(at('重点') + 2, at('第三段'))).toEqual(['b2', '第二段', null])
    expect(between(at('重点'), at('第三段') + 2)).toEqual(['b0', '重点 ', '第三'])
    expect(target(new AllSelection(doc))).toEqual(['b0', '第一段  重点 ', '第三段'])
    // 只选中了空白，等于没有选字。
    expect(between(at('重点') - 2, at('重点'))).toEqual(['b0', null, null])
  })

  it('没有选中文字时批注整段；代码块、图片批注整块，单元格里的字可以单独批注', () => {
    const { doc, at, typeAt, between, target } = open(
      paragraph(text('正文')),
      { type: 'codeBlock', content: [text('const a = 1')] },
      { type: 'imageBlock', attrs: { src: 'a.png' } },
      { type: 'table', content: [{ type: 'tableRow', content: [cell('甲项目'), cell('乙项目')] }] },
    )
    expect(between(at('正文') + 1, at('正文') + 1)).toEqual(['b0', null, null])
    expect(between(at('const'), at('const') + 5)).toEqual(['b1', null, null])
    expect(between(at('正文'), at('const') + 5)).toEqual(['b0', '正文', null])
    expect(target(NodeSelection.create(doc, typeAt('imageBlock')))).toEqual(['b2', null, null])
    // 单元格里的几个字与段落里一样，可以只批注它们。
    expect(between(at('乙项目'), at('乙项目') + 1)).toEqual(['b3', '乙', null])
  })

  it('单独选中一个行内公式也算选中了字；只选到待审新增的字时批注整段', () => {
    const inserted: JSONContent = { ...text('新增'), marks: [{ type: 'revisionMark', attrs: { changeType: 'insert' } }] }
    const { doc, at, typeAt, between, target } = open(
      paragraph(text('能量 '), { type: 'inlineLatex', attrs: { latexSource: 'E=mc^2' } }, text(' 守恒')),
      paragraph(text('原有'), inserted, text('正文')),
    )
    expect(target(NodeSelection.create(doc, typeAt('inlineLatex')))).toEqual(['b0', '\uFFFC', null])
    expect(between(at('新增'), at('新增') + 2)).toEqual(['b1', null, null])
    expect(between(at('原有'), at('正文') + 2)).toEqual(['b1', '原有正文', null])
  })
})

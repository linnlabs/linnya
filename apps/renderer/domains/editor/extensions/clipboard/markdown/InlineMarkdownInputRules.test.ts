// @vitest-environment jsdom

import { Editor, Extension, Mark } from '@tiptap/core'
import Document from '@tiptap/extension-document'
import Paragraph from '@tiptap/extension-paragraph'
import StarterKit from '@tiptap/starter-kit'
import Text from '@tiptap/extension-text'
import { afterEach, describe, expect, it } from 'vitest'
import LinkMark from '../../../marks/Link'
import { TimestampNode } from '../../../blocks/AudioBlock/ui/content-panel/TimestampExtension'
import { ColumnReferenceNode } from '../../../blocks/TableBlock/ColumnReferenceNode'
import { guardExtensionMarkInputRules } from '../../../functions/inputRuleRange'
import { CommonMarkdownInputRules } from './CommonMarkdownInputRules'
import { InlineMarkdownInputRules } from './InlineMarkdownInputRules'

const SimpleBold = Mark.create({ name: 'bold', parseHTML: () => [{ tag: 'strong' }], renderHTML: () => ['strong', 0] })
const SimpleItalic = Mark.create({ name: 'italic', parseHTML: () => [{ tag: 'em' }], renderHTML: () => ['em', 0] })
const SimpleStrike = Mark.create({ name: 'strike', parseHTML: () => [{ tag: 's' }], renderHTML: () => ['s', 0] })

let editor: Editor | null = null

afterEach(() => {
  editor?.destroy()
  editor = null
})

function simulateTextInput(instance: Editor, text: string): void {
  const { from, to } = instance.state.selection
  let handled = false
  instance.view.someProp('handleTextInput', handler => {
    if (handler(instance.view, from, to, text, () => instance.state.tr.insertText(text, from, to))) {
      handled = true
      return true
    }
    return false
  })
  if (!handled) {
    instance.view.dispatch(instance.state.tr.insertText(text, from, to))
  }
}

function createEditor(
  content = '<p></p>',
  insertedImages: Array<{ src: string; alt?: string }> = [],
): Editor {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const imageCommandStub = Extension.create({
    name: 'imageCommandStub',
    addCommands() {
      return {
        setImage: (attrs: { src: string; alt?: string }) => () => {
          insertedImages.push(attrs)
          return true
        },
      }
    },
  })
  editor = new Editor({
    element: host,
    extensions: [
      Document,
      Paragraph,
      Text,
      SimpleBold,
      SimpleItalic,
      SimpleStrike,
      LinkMark,
      imageCommandStub,
      InlineMarkdownInputRules,
      CommonMarkdownInputRules,
      ColumnReferenceNode.configure({
        validateRef: refKey => (refKey === 'A' ? '#123456' : null),
      }),
    ],
    content,
  })
  return editor
}

describe('Markdown 与列引用输入规则在多字符插入与逐字输入下的位置计算', () => {
  it('一次性插入含加粗、斜体、删除线、链接、图片或列引用的多字符文本时不越界报错', () => {
    const samples = [
      '前文 **粗体** 后文',
      '前文 *斜体* 后文',
      '前文 ***粗斜*** 后文',
      '前文 ~~删除~~ 后文',
      '前文 [链接](https://example.com) 后文',
      '前文 **结尾粗体**',
      '前文 ~~结尾删除~~',
      '前文 [结尾链接](https://example.com)',
      '前文 ![图示](https://example.com/a.png)',
      '前文 {{A}}',
    ]

    for (const sample of samples) {
      const insertedImages: Array<{ src: string; alt: string }> = []
      const instance = createEditor('<p></p>', insertedImages)
      instance.commands.setTextSelection(1)
      expect(() => simulateTextInput(instance, sample)).not.toThrow()
      expect(instance.state.doc.textContent).toBe(sample)
      expect(insertedImages).toEqual([])
      instance.destroy()
      editor = null
    }
  })

  it('逐字输入行内链接、强调与图片语法可准确替换当前匹配区间且不误删前文字符', () => {
    const insertedImages: Array<{ src: string; alt: string }> = []
    const instance = createEditor('<p>见</p>', insertedImages)
    instance.commands.setTextSelection(instance.state.doc.content.size - 1)

    for (const ch of '[官网](https://example.com)') {
      simulateTextInput(instance, ch)
    }

    expect(instance.state.doc.textContent).toBe('见官网')
    const linkMarks: Array<{ text: string; href: unknown }> = []
    instance.state.doc.descendants(node => {
      if (node.isText && node.text) {
        const link = node.marks.find(mark => mark.type.name === 'link')
        if (link) linkMarks.push({ text: node.text, href: link.attrs.href })
      }
    })
    expect(linkMarks).toEqual([{ text: '官网', href: 'https://example.com' }])

    for (const ch of ' **重点**') {
      simulateTextInput(instance, ch)
    }
    expect(instance.state.doc.textContent).toBe('见官网 重点')

    for (const ch of ' ![图](https://example.com/a.png)') {
      simulateTextInput(instance, ch)
    }
    expect(instance.state.doc.textContent).toBe('见官网 重点 ')
    expect(insertedImages).toEqual([{ alt: '图', src: 'https://example.com/a.png' }])
  })

  it('配合真实 StarterKit 的加粗、斜体、删除线与时间戳规则整段插入时不越界且不破坏后续正文', () => {
    const samples = [
      '前文 **粗体**',
      '前文 __粗体__',
      '前文 *斜体*',
      '前文 _斜体_',
      '前文 ~~删除~~',
      '前文 @time',
    ]

    for (const sample of samples) {
      const host = document.createElement('div')
      document.body.appendChild(host)
      const instance = new Editor({
        element: host,
        extensions: [
          guardExtensionMarkInputRules(StarterKit.configure({
            code: false,
            link: false,
            underline: false,
            listKeymap: false,
          })),
          LinkMark,
          InlineMarkdownInputRules,
          TimestampNode.configure({ getCurrentPlayTime: () => 65 }),
        ],
        content: '<p></p>',
      })
      editor = instance
      instance.commands.setTextSelection(1)
      expect(() => simulateTextInput(instance, sample)).not.toThrow()
      expect(instance.state.doc.textContent).toBe(sample)
      instance.destroy()
      editor = null

      const trailingHost = document.createElement('div')
      document.body.appendChild(trailingHost)
      const trailing = '这是原本位于光标之后的文字内容'
      const trailingInstance = new Editor({
        element: trailingHost,
        extensions: [
          guardExtensionMarkInputRules(StarterKit.configure({
            code: false,
            link: false,
            underline: false,
            listKeymap: false,
          })),
          LinkMark,
          InlineMarkdownInputRules,
          TimestampNode.configure({ getCurrentPlayTime: () => 65 }),
        ],
        content: `<p>${trailing}</p>`,
      })
      editor = trailingInstance
      trailingInstance.commands.setTextSelection(1)
      expect(() => simulateTextInput(trailingInstance, sample)).not.toThrow()
      expect(trailingInstance.state.doc.textContent).toBe(`${sample}${trailing}`)
      trailingInstance.destroy()
      editor = null
    }
  })
})

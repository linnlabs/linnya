// @vitest-environment jsdom

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import Document from '@tiptap/extension-document'
import Paragraph from '@tiptap/extension-paragraph'
import Text from '@tiptap/extension-text'
import { Editor } from '@tiptap/vue-3'
import { afterEach, describe, expect, it } from 'vitest'

import LinkMark from './Link'

describe('LinkMark', () => {
  let editor: Editor | null = null

  afterEach(() => {
    editor?.destroy()
    editor = null
  })

  it('在 JSON、HTML 与命令之间保留 href/title 合同', () => {
    editor = new Editor({
      extensions: [Document, Paragraph, Text, LinkMark],
      content: '<p><a href="https://example.com" title="示例">链接</a></p>',
    })

    expect(editor.getJSON().content?.[0]?.content?.[0]?.marks?.[0]).toEqual({
      type: 'link',
      attrs: {
        href: 'https://example.com',
        title: '示例',
      },
    })

    editor.commands.selectAll()
    expect(editor.commands.setLink({ href: 'https://example.com/new', title: null })).toBe(true)
    expect(editor.getJSON().content?.[0]?.content?.[0]?.marks?.[0]?.attrs).toEqual({
      href: 'https://example.com/new',
      title: null,
    })

    const rendered = new DOMParser().parseFromString(editor.getHTML(), 'text/html')
    expect(rendered.querySelector('a')?.getAttribute('href')).toBe('https://example.com/new')
  })

  it('正文链接覆盖全局 reset、与对话消息链接同用主色并带下划线，不覆盖自带类名的参考文献链接', () => {
    const resetCss = readFileSync(resolve(process.cwd(), 'apps/renderer/app/styles/base/reset.css'), 'utf8')
    const editorMainCss = readFileSync(
      resolve(process.cwd(), 'apps/renderer/domains/editor/styles/components/EditorMainContent.css'),
      'utf8',
    )
    const citationCss = readFileSync(
      resolve(process.cwd(), 'apps/renderer/domains/editor/features/citation/render/citationRender.css'),
      'utf8',
    )

    const styleEl = document.createElement('style')
    styleEl.textContent = `${resetCss}\n${editorMainCss}\n${citationCss}`
    document.head.append(styleEl)

    const container = document.createElement('div')
    container.className = 'editor-main-content'
    document.body.append(container)

    try {
      editor = new Editor({
        element: container,
        extensions: [Document, Paragraph, Text, LinkMark],
        content: '<p>清晨记录潮位，午后复核。</p>',
      })
      editor.commands.setTextSelection({ from: 1, to: 8 })
      expect(editor.commands.setLink({ href: 'https://example.invalid/sample' })).toBe(true)

      const link = container.querySelector('.ProseMirror a[href]')
      if (!(link instanceof HTMLAnchorElement)) {
        throw new Error('Missing rendered link element')
      }

      const linkStyle = getComputedStyle(link)
      // 语义链接色跟随产品主色，与对话消息链接（--markstream-message-accent → --color-accent）同色。
      expect(linkStyle.color).toBe('var(--color-text-link)')
      expect(linkStyle.textDecoration).toContain('underline')
      expect(linkStyle.textUnderlineOffset).toBe('3px')

      // 参考文献条目 URL 自带类名，不应被正文链接规则强行加上静止下划线或改写颜色。
      const bibliographyLink = document.createElement('a')
      bibliographyLink.className = 'bibliography-entry-url'
      bibliographyLink.href = 'https://example.invalid/bib'
      bibliographyLink.textContent = 'https://example.invalid/bib'
      editor.view.dom.append(bibliographyLink)
      const bibStyle = getComputedStyle(bibliographyLink)
      expect(bibStyle.color).toBe('var(--color-info-text)')
      expect(bibStyle.textDecoration).toBe('none')
    } finally {
      styleEl.remove()
      container.remove()
    }
  })
})

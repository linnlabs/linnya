import { describe, expect, it } from 'vitest'
import { getMarkdown, parseMarkdownToStructure } from '../src'

// 注释、文档类型声明、CDATA 不是元素，没有闭合标签：不能进标签栈吞掉后面的段落，
// 注释里的 `[`、`-` 也不能被拼进正则。
describe('html comments and declarations at block start', () => {
  it('parses blocks after a comment whose text contains link brackets', () => {
    const nodes = parseMarkdownToStructure(
      '<!--[![coverage][codecov-image]][codecov-url]-->\n\n**段落** A\n\n段落 B',
      getMarkdown(),
      { requireClosingStrong: true },
    )
    expect(nodes.map(node => node.type)).toEqual(['html_block', 'paragraph', 'paragraph'])
    expect(nodes[1]).toMatchObject({ children: [{ type: 'strong' }, { type: 'text', content: ' A' }] })
  })

  it.each(['<!-- note -->', '<!DOCTYPE html>', '<![CDATA[x]]>'])('%s does not swallow the following blocks', (opener) => {
    const nodes = parseMarkdownToStructure(`${opener}\n\n# 标题\n\n正文`, getMarkdown(), { requireClosingStrong: true })
    expect(nodes.map(node => node.type)).toEqual(['html_block', 'heading', 'paragraph'])
  })
})

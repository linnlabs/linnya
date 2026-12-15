import type { MarkdownToken, TableNode } from '../src/types'
import { describe, expect, it } from 'vitest'
import { getMarkdown, parseMarkdownToStructure } from '../src'
import { fixTableTokens } from '../src/plugins/fixTableTokens'

describe('table escaped pipes', () => {
  it('keeps escaped pipes inside cells and inline code in complete tables', () => {
    const md = getMarkdown()
    const markdown = [
      '| Col\\|1 | `Code\\|2` |',
      '| --- | --- |',
      '| a\\|b | `x\\|y` |',
      '| end\\| |  |',
    ].join('\n')

    const nodes = parseMarkdownToStructure(markdown, md)
    const table = nodes.find((node): node is TableNode => node.type === 'table')
    expect(table).toBeDefined()
    if (!table)
      return

    expect(table.header.cells).toHaveLength(2)
    expect(table.header.cells[0].raw).toBe('Col|1')
    expect(table.header.cells[1].children[0]).toMatchObject({ type: 'inline_code', code: 'Code|2' })
    expect(table.rows).toHaveLength(2)
    expect(table.rows[0].cells[0].raw).toBe('a|b')
    expect(table.rows[0].cells[1].children[0]).toMatchObject({ type: 'inline_code', code: 'x|y' })
    expect(table.rows[1].cells[0].raw).toBe('end|')
    expect(table.rows[1].cells[1].raw).toBe('')
  })

  it('preserves escaped pipes when fixTableTokens handles streaming table headers', () => {
    const headerOnlyTokens: MarkdownToken[] = [
      { type: 'paragraph_open', tag: 'p', content: '' },
      {
        type: 'inline',
        tag: '',
        content: '| a\\|b | end\\|',
        children: [{ type: 'text', tag: '', content: '| a\\|b | end\\|' }],
      },
      { type: 'paragraph_close', tag: 'p', content: '' },
    ]
    const headerOnly = fixTableTokens(headerOnlyTokens)

    const headerCells = headerOnly
      .filter(token => token.type === 'inline')
      .map(token => token.content)
    expect(headerCells).toEqual(['a|b', 'end|'])

    const separatorPrefixTokens: MarkdownToken[] = [
      { type: 'paragraph_open', tag: 'p', content: '' },
      {
        type: 'inline',
        tag: '',
        content: '| a\\|b | end\\|\n|---',
        children: [{ type: 'text', tag: '', content: '| a\\|b | end\\|' }],
      },
      { type: 'paragraph_close', tag: 'p', content: '' },
    ]
    const headerWithSeparatorPrefix = fixTableTokens(separatorPrefixTokens)

    const separatorHeaderCells = headerWithSeparatorPrefix
      .filter(token => token.type === 'inline')
      .map(token => token.content)
    expect(separatorHeaderCells).toEqual(['a|b', 'end|'])
  })
})

import type { TableNode } from '../src/types'
import { describe, expect, it } from 'vitest'
import { getMarkdown, parseMarkdownToStructure } from '../src'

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

  it('preserves escaped pipes and inline formatting in streaming table headers through full parseMarkdownToStructure', () => {
    const md = getMarkdown('streaming-escaped-pipe')

    for (const partial of [
      '| a\\|b | end\\|\n|',
      '| a\\|b | end\\|\n|---',
      '| a\\|b | end\\|\n| --- |',
    ]) {
      const nodes = parseMarkdownToStructure(partial, md)
      const table = nodes.find((node): node is TableNode => node.type === 'table')
      expect(table, partial).toBeDefined()
      expect(table?.loading, partial).toBe(true)
      expect(table?.header.cells.map(cell => cell.raw), partial).toEqual(['a|b', 'end|'])
    }

    const formattedPartial = parseMarkdownToStructure('| **Col\\|1** | `Code\\|2` |\n| ---', md)
    const formattedTable = formattedPartial.find((node): node is TableNode => node.type === 'table')
    expect(formattedTable?.loading).toBe(true)
    expect(formattedTable?.header.cells).toHaveLength(2)
    expect(formattedTable?.header.cells[0].children[0]).toMatchObject({ type: 'strong' })
    expect(formattedTable?.header.cells[1].children[0]).toMatchObject({ type: 'inline_code', code: 'Code|2' })
  })
})

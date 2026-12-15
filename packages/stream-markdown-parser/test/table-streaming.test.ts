import type { TableNode } from '../src/types'
import { describe, expect, it } from 'vitest'
import { getMarkdown, parseMarkdownToStructure } from '../src'

describe('streaming partial tables', () => {
  it('renders populated headers smoothly across character-by-character streaming without blank tables or separator flicker', () => {
    const md = getMarkdown('streaming-table-char-by-char')
    const markdown = [
      '结果如下：',
      '',
      '| 季度 | **营收** | `公式` | 备注 |',
      '| --- | ---: | :---: | --- |',
      '| Q1 | 120 | $E=mc^2$ | 正常 |',
    ].join('\n')

    const tableStart = markdown.indexOf('| 季度')
    const separatorLineStart = markdown.indexOf('\n| ---') + 2 // 已出现 `\n|`
    const bodyStart = markdown.indexOf('\n| Q1')

    for (let len = tableStart + 1; len <= markdown.length; len += 1) {
      const prefix = markdown.slice(0, len)
      const nodes = parseMarkdownToStructure(prefix, md)
      const last = nodes[nodes.length - 1]
      expect(last, `prefix=${JSON.stringify(prefix)}`).toBeDefined()

      if (len < separatorLineStart) {
        // 第一行未出现分隔行前保持段落可见，不替换成空表头表格。
        expect(last.type, `prefix=${JSON.stringify(prefix)}`).toBe('paragraph')
        expect(last.raw.length, `prefix=${JSON.stringify(prefix)}`).toBeGreaterThan(0)
        continue
      }

      // 从第二行出现 `|` 起始终保持为带完整 4 列表头的 table，不再退回裸分隔符段落。
      expect(last.type, `prefix=${JSON.stringify(prefix)}`).toBe('table')
      const table = last as TableNode
      expect(table.header.cells, `prefix=${JSON.stringify(prefix)}`).toHaveLength(4)
      expect(table.header.cells.map(cell => cell.raw), `prefix=${JSON.stringify(prefix)}`).toEqual([
        '季度',
        '**营收**',
        '`公式`',
        '备注',
      ])
      expect(table.header.cells[1].children[0], `prefix=${JSON.stringify(prefix)}`).toMatchObject({ type: 'strong' })
      expect(table.header.cells[2].children[0], `prefix=${JSON.stringify(prefix)}`).toMatchObject({
        type: 'inline_code',
        code: '公式',
      })

      if (len > bodyStart + 1) {
        expect(table.loading, `prefix=${JSON.stringify(prefix)}`).toBe(false)
        expect(table.rows.length, `prefix=${JSON.stringify(prefix)}`).toBe(1)
      }
    }
  })

  it('supports tight separator prefixes without flickering back to paragraphs', () => {
    const md = getMarkdown('streaming-table-tight')
    for (const prefix of [
      '| 指标 | 数值 |\n|',
      '| 指标 | 数值 |\n|-',
      '| 指标 | 数值 |\n|---',
      '| 指标 | 数值 |\n|---|',
      '| 指标 | 数值 |\n|---|-',
    ]) {
      const nodes = parseMarkdownToStructure(prefix, md)
      expect(nodes).toHaveLength(1)
      expect(nodes[0].type, prefix).toBe('table')
      const table = nodes[0] as TableNode
      expect(table.header.cells.map(cell => cell.raw), prefix).toEqual(['指标', '数值'])
    }
  })

  it('does not hijack non-table pipe prose, headings, or over-wide separators into tables', () => {
    const md = getMarkdown('streaming-table-non-table')
    const prose = parseMarkdownToStructure('|x| = 5', md)
    expect(prose).toHaveLength(1)
    expect(prose[0].type).toBe('paragraph')
    expect(prose[0].raw).toBe('|x| = 5')

    const absExpr = parseMarkdownToStructure('|a| + |b|', md)
    expect(absExpr).toHaveLength(1)
    expect(absExpr[0].type).toBe('paragraph')

    const heading = parseMarkdownToStructure('# | A | B |', md)
    expect(heading).toHaveLength(1)
    expect(heading[0].type).toBe('heading')

    const proseSecondLine = parseMarkdownToStructure('| 指标 | 数值 |\n普通说明', md)
    expect(proseSecondLine).toHaveLength(1)
    expect(proseSecondLine[0].type).toBe('paragraph')

    const overWide = parseMarkdownToStructure('| A | B |\n| --- | --- | --- |', md)
    expect(overWide).toHaveLength(1)
    expect(overWide[0].type).toBe('paragraph')
  })
})

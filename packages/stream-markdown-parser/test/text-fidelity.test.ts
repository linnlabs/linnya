import type { ParsedNode } from '../src'
import { describe, expect, it } from 'vitest'
import { getMarkdown, parseMarkdownToStructure } from '../src'

/**
 * 正文保真：解析器只能把 markdown-it 正式认出的标记变成格式，不能增删或挪动任何文字。
 * 检查方式：把解析结果按原标记写回去，必须与原文逐字相同。
 */
const MARKERS: Record<string, string> = { strong: '**', emphasis: '*', strikethrough: '~~' }

function writeBack(nodes: readonly ParsedNode[]): string {
  return nodes.map((node) => {
    const marker = MARKERS[node.type]
    if (marker && 'children' in node)
      return `${marker}${writeBack(node.children)}${marker}`
    if (node.type === 'inline_code')
      return `\`${node.code}\``
    if (node.type === 'text')
      return node.content
    if ('children' in node && Array.isArray(node.children))
      return writeBack(node.children)
    throw new Error(`unexpected node ${node.type}`)
  }).join('')
}

/** 只留文字，不含任何格式标记。 */
function visibleText(nodes: readonly ParsedNode[]): string {
  return nodes.map((node) => {
    if (node.type === 'inline_code')
      return node.code
    if (node.type === 'text')
      return node.content
    if (node.type === 'list')
      return visibleText(node.items)
    if ('children' in node && Array.isArray(node.children))
      return visibleText(node.children)
    return ''
  }).join('')
}

function parseComplete(markdown: string): ParsedNode[] {
  return parseMarkdownToStructure(markdown, getMarkdown(), { requireClosingStrong: true })
}

function parseStreaming(markdown: string): ParsedNode[] {
  return parseMarkdownToStructure(markdown, getMarkdown())
}

function paragraphChildren(nodes: readonly ParsedNode[]): ParsedNode[] {
  expect(nodes).toHaveLength(1)
  const [paragraph] = nodes
  if (paragraph.type !== 'paragraph')
    throw new Error(`expected paragraph, got ${paragraph.type}`)
  return paragraph.children
}

// 对话里实际出现过的、只是看起来像强调标记的正常文字。
const ORDINARY_TEXT = [
  '上限是 1024 * 1024 字节',
  '缓存 1024 * 1024，合计 2 * 3 MB',
  '~~旧价：~~新价',
  '*说明：*后文',
  '注释写成 /* 样式 */ 即可',
  '保持约 6 的 L* 差（只亮 1.8 L* 的那种）',
  'config.columns[*].width',
  'Run once a day, i.e. “0 0 * * *”.',
  '必须能稳定往返（尤其是 data-* 属性）',
  '/* styles/main.css */',
  '如何处理未闭合的 ** 加粗分隔符。默认值：true。',
  'applies_to: apps/renderer/**',
  '以排序下标floor((N-1)*q)计算P50/P95；空集合没有0或伪造样本',
  'opts.cert: [ /* strings or binaries */ ],',
  'delayedStream.maxDataSize = 1024 * 1024',
  'Must be an integer between 0 and 2**32.',
  '(*) presets define combinations of active rules',
  '/* a.css */ 和 2**32',
  '按 ` 键切换',
  '**`a`：**说明',
  '用**`code`**命令',
  '缺乏**多跳推理（Multi-hop Reasoning）**与**隐性关联发现（Serendipity）**的痛点',
  '当 a<b 时成立',
  '如果 x < y，返回 1',
  '价格是 5$',
]

describe('completed answers keep every character in order', () => {
  it.each(ORDINARY_TEXT)('%s', (source) => {
    expect(writeBack(paragraphChildren(parseComplete(source)))).toBe(source)
  })

  it('does not drop later list items after a bare <', () => {
    const nodes = parseComplete('- 第一项 a<b\n- 第二项')
    expect(visibleText(nodes)).toBe('第一项 a<b第二项')
  })

  it('keeps generic type brackets next to links', () => {
    const nodes = parseComplete('Returns **[Array](https://a.dev)<[number](https://b.dev)>**')
    expect(visibleText(nodes)).toBe('Returns Array<number>')
  })
})

describe('bold next to Chinese punctuation', () => {
  it.each([
    ['**注意：**请先备份', '注意：', '请先备份'],
    ['他说**“可以”**然后走了', '“可以”', '然后走了'],
    ['**重点（必读）**内容', '重点（必读）', '内容'],
  ])('%s is bold', (source, bold, after) => {
    for (const nodes of [parseComplete(source), parseStreaming(source)]) {
      const children = paragraphChildren(nodes)
      const strong = children.find(child => child.type === 'strong')
      expect(strong && visibleText([strong])).toBe(bold)
      expect(writeBack(children)).toBe(source)
      expect(visibleText(children).endsWith(after)).toBe(true)
    }
  })

  it('does not pair ** separated by spaces', () => {
    const source = 'a ** b ** c'
    expect(writeBack(paragraphChildren(parseComplete(source)))).toBe(source)
  })
})

describe('streaming the same text character by character', () => {
  // 去掉强调与代码标记后比较：流式过程中可以暂时不显示半个标记，但不能丢掉或挪动任何文字。
  const withoutMarkers = (text: string) => text.replace(/[*~`]/g, '')

  // 最后一段里有没配上对的 `**`、反引号或末尾的 `$`：流式时按“正在打字”显示，写完才按原文，
  // 这些例子的最终形态以完成态为准（渲染端在写完时会按完成态重解析）。
  const endsMidMarker = new Set([
    'applies_to: apps/renderer/**',
    'Must be an integer between 0 and 2**32.',
    '按 ` 键切换',
    '/* a.css */ 和 2**32',
    '**`a`：**说明',
    '用**`code`**命令',
    '缺乏**多跳推理（Multi-hop Reasoning）**与**隐性关联发现（Serendipity）**的痛点',
    '价格是 5$',
  ])

  const samples = [
    ...ORDINARY_TEXT.filter(source => !source.includes('<')),
    '**注意：**请先备份',
    '他说**“可以”**然后走了',
    '第一段 *强调*、2**32 与 **加粗**\n\n第二段之后还有文字',
  ]

  it.each(samples)('%s', (source) => {
    for (let end = 1; end <= source.length; end++) {
      const prefix = source.slice(0, end)
      const shown = withoutMarkers(visibleText(parseStreaming(prefix)).replace(/\s+/g, ''))
      const expected = withoutMarkers(prefix.replace(/\s+/g, ''))
      // 文末可能暂时少一个刚打出的 `(` 或 `$`（可能是链接或公式的开头），其余必须一字不差。
      expect([expected, expected.replace(/[($]$/, '')]).toContain(shown)
    }
    if (!endsMidMarker.has(source))
      expect(parseStreaming(source)).toEqual(parseComplete(source))
  })

  it('shows an unclosed ** at the very end as bold while streaming', () => {
    const children = paragraphChildren(parseStreaming('先备份，**注意'))
    expect(children.map(child => child.type)).toEqual(['text', 'strong'])
    expect(visibleText(children)).toBe('先备份，注意')
  })

  it('keeps an unclosed ** in an earlier paragraph as written while streaming', () => {
    const nodes = parseStreaming('上限 2**32\n\n第二段正在')
    expect(visibleText(nodes.slice(0, 1))).toBe('上限 2**32')
  })
})

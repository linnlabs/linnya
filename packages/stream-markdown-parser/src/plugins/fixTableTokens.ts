import type { MarkdownIt } from 'markdown-it-ts'
import type { MarkdownToken } from '../types'

interface CoreRuleStateLike {
  tokens?: MarkdownToken[]
}

export function applyFixTableTokens(md: MarkdownIt) {
  // 必须挂在 block 之后、inline 之前：此时 markdown-it 已完成块级切分，尚未解析行内语法。
  // 这里只读取 paragraph 内 inline token 的原始 `content`，把“表头行 + 半截分隔行”改写成
  // 表格表头结构，并将每个 th 的 inline token 的 children 置为空数组，交由紧随其后的
  // inline 阶段统一解析粗体、行内代码、公式和链接，避免手写纯文本节点丢失格式或重复解析。
  md.core.ruler.after('block', 'fix_table_tokens', (state: unknown) => {
    const s = state as CoreRuleStateLike
    try {
      const toks = s.tokens ?? []
      const fixed = fixTableTokens(toks)
      if (Array.isArray(fixed))
        s.tokens = fixed
    }
    catch (e) {
      // swallow errors to avoid breaking parsing; keep original tokens
      console.error('[applyFixTableTokens] failed to fix table tokens', e)
    }
  })
}

function createStart(): MarkdownToken[] {
  return [
    {
      type: 'table_open',
      tag: 'table',
      attrs: null,
      map: null,
      children: null,
      content: '',
      markup: '',
      info: '',
      level: 0,
      loading: true,
      meta: null,
    },
    {
      type: 'thead_open',
      tag: 'thead',
      attrs: null,
      block: true,
      level: 1,
      children: null,
    },
    {
      type: 'tr_open',
      tag: 'tr',
      attrs: null,
      block: true,
      level: 2,
      children: null,
    },
  ] as unknown as MarkdownToken[]
}

function createEnd(): MarkdownToken[] {
  return [
    {
      type: 'tr_close',
      tag: 'tr',
      attrs: null,
      block: true,
      level: 2,
      children: null,
    },
    {
      type: 'thead_close',
      tag: 'thead',
      attrs: null,
      block: true,
      level: 1,
      children: null,
    },
    {
      type: 'table_close',
      tag: 'table',
      attrs: null,
      map: null,
      children: null,
      content: '',
      markup: '',
      info: '',
      level: 0,
      meta: null,
    },
  ] as unknown as MarkdownToken[]
}

function createTh(text: string): MarkdownToken[] {
  return [
    {
      type: 'th_open',
      tag: 'th',
      attrs: null,
      block: true,
      level: 3,
      children: null,
    },
    {
      type: 'inline',
      tag: '',
      // 置空数组供 markdown-it 随后的 inline 阶段填充真实行内 token（粗体/代码/公式/链接）。
      children: [],
      content: text,
      level: 4,
      attrs: null,
      block: true,
    },
    {
      type: 'th_close',
      tag: 'th',
      attrs: null,
      block: true,
      level: 3,
      children: null,
    },
  ] as unknown as MarkdownToken[]
}

function hasUnescapedPipe(line: string): boolean {
  for (let index = 0; index < line.length; index += 1) {
    const ch = line[index]
    if (ch === '\\' && line[index + 1] === '|') {
      index += 1
      continue
    }
    if (ch === '|')
      return true
  }
  return false
}

function splitPipeHeaderCells(line: string): string[] {
  const trimmed = line.trim()
  if (!trimmed)
    return []
  const cells: string[] = []
  let current = ''
  for (let index = 0; index < trimmed.length; index += 1) {
    const ch = trimmed[index]
    if (ch === '\\' && trimmed[index + 1] === '|') {
      current += '|'
      index += 1
      continue
    }
    if (ch === '|') {
      cells.push(current)
      current = ''
      continue
    }
    current += ch
  }
  cells.push(current)
  if (cells.length > 0 && cells[0] === '')
    cells.shift()
  if (cells.length > 0 && cells[cells.length - 1] === '')
    cells.pop()
  return cells.map(cell => cell.trim())
}

/**
 * 识别流式输出到一半的 GFM 表格分隔行前缀（如 `|`、`| -`、`| --- | ---: |`、`|---`、`--- |`）。
 * 排除纯 `---`（避免与 Setext 标题/分隔线冲突）以及带正文字符的普通第二行。
 */
function isPartialTableSeparatorLine(line: string): boolean {
  return /^\s*(?:\|[\s|:-]*|:?-+:?\s*\|[\s|:-]*)$/.test(line)
}

export function fixTableTokens(tokens: MarkdownToken[]): MarkdownToken[] {
  const fixedTokens = [...tokens]
  if (tokens.length < 3)
    return fixedTokens
  const i = tokens.length - 2
  const openToken = tokens[i - 1]
  const token = tokens[i]
  const closeToken = tokens[i + 1]
  if (openToken?.type !== 'paragraph_open' || token?.type !== 'inline' || closeToken?.type !== 'paragraph_close')
    return fixedTokens

  const tcontent = String(token.content ?? '')
  const lines = tcontent.split('\n')
  // 仅在第二行已经出现表格分隔行前缀时才提前转为 loading 表格，
  // 避免把单行含竖线的普通正文（如 `|x| = 5`）误判成表格，也消除分隔行逐字输出时的原始 `| --- |` 闪烁。
  if (lines.length !== 2)
    return fixedTokens

  const [headerLine, separatorLine] = lines
  if (!hasUnescapedPipe(headerLine) || !isPartialTableSeparatorLine(separatorLine))
    return fixedTokens

  const headerCells = splitPipeHeaderCells(headerLine)
  if (headerCells.length === 0)
    return fixedTokens

  const separatorCells = splitPipeHeaderCells(separatorLine)
  if (separatorCells.length > headerCells.length)
    return fixedTokens

  const body = headerCells.flatMap(cell => createTh(cell))
  const insert = [
    ...createStart(),
    ...body,
    ...createEnd(),
  ]
  fixedTokens.splice(i - 1, 3, ...insert)
  return fixedTokens
}

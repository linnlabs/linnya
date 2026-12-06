import { computePlainTextDiff } from '@linnya/text-diff-core'

import type {
  TableRevisionAlignment,
  TableRevisionLine,
} from '../definitions/tableRevisionStructure'

/**
 * 原表与提议表的行列对齐（纯函数）。
 *
 * 数据库里一张表只有一条整表 Pending，“改了哪一行哪一列”不在存储里，只能显示时比较得出。
 * 做法参考开源表格比较库 daff：先按表头把列配上，再用配上的列拼出每行的比较键，最后按行比较。
 * 行、列都没有稳定身份，所以：
 * - 行挪了位置显示为“删一行加一行”；
 * - 同一空档里成对出现的删 / 增，配上的列有一半以上内容相同算“改了这一行”；
 * - 表头改名：同一空档里删、增的列数相等时按位置配对，视为同一列改了表头字。
 *
 * 返回 null 表示对不准，调用方必须退回整表显示：
 * 列顺序互换（同一表头既被删又被加）、一列都配不上、或表头行本身不能对应。
 */

/** 单元格比较键组成的表：每行同样多的格，第 0 行是表头。 */
export type TableTextGrid = readonly (readonly string[])[]

type DiffOp = { type: 'equal' | 'delete' | 'insert'; count: number }

/** BMP 私用区 U+E000–U+F8FF：每个字符恰好一个 UTF-16 单位，diff 不会把它从中间切开。 */
const PRIVATE_USE_START = 0xe000
const PRIVATE_USE_SIZE = 0xf900 - 0xe000

/**
 * 把字符串序列交给共享的文本 diff 找最长公共子序列：每个不同的键映射成一个私用区字符。
 * 不能用补充平面字符：它占两个 UTF-16 单位，diff 会把相同的高位代理当成公共前缀切开。
 * 不同的行超过私用区容量（6400）时返回 null，交回整表显示。
 */
function diffSequences(baseline: readonly string[], proposed: readonly string[]): DiffOp[] | null {
  const codes = new Map<string, string>()
  const encode = (key: string): string => {
    const known = codes.get(key)
    if (known) return known
    const code = String.fromCharCode(PRIVATE_USE_START + codes.size)
    codes.set(key, code)
    return code
  }
  const baselineEncoded = baseline.map(encode).join('')
  const proposedEncoded = proposed.map(encode).join('')
  if (codes.size > PRIVATE_USE_SIZE) return null
  // 关掉“好读”的清理：这里要的是真实的公共行列，不是给人读的 diff。
  return computePlainTextDiff(baselineEncoded, proposedEncoded, { efficiencyCleanup: false })
    .map(segment => ({ type: segment.type, count: segment.text.length }))
}

/**
 * 把 diff 结果展开成对齐行：锚点之间的空档里，`pair` 判断为同一项的按顺序配成“修改”，
 * 其余被删的排在被加的前面。
 */
function expandLines(ops: readonly DiffOp[], pair: (baseline: number, proposed: number) => boolean): TableRevisionLine[] {
  const lines: TableRevisionLine[] = []
  let baselineIndex = 0
  let proposedIndex = 0
  let gapDeleted: number[] = []
  let gapInserted: number[] = []
  // 空档内按顺序配对：被加的一行向后找第一条能配上的被删行，跳过的被删行就是真的删了。
  // 例：删“设计”、改“实现”的状态 → 空档是删[设计, 实现]、加[实现']；若只比较队首，
  // “设计”配不上“实现'”就会把“实现”也显示成删一行加一行。
  // 显示顺序：同一段里先列被删的，再列被加的，最后是配上的那一行。
  const flushGap = () => {
    let deletedIndex = 0
    let waitingInserted: number[] = []
    const emitDeletedUntil = (end: number) => {
      for (; deletedIndex < end; deletedIndex++) lines.push({ kind: 'deleted', baseline: gapDeleted[deletedIndex] })
      waitingInserted.forEach(proposed => lines.push({ kind: 'inserted', proposed }))
      waitingInserted = []
    }
    for (const proposed of gapInserted) {
      const match = gapDeleted.findIndex((baseline, index) => index >= deletedIndex && pair(baseline, proposed))
      if (match < 0) { waitingInserted.push(proposed); continue }
      emitDeletedUntil(match)
      lines.push({ kind: 'modified', baseline: gapDeleted[match], proposed })
      deletedIndex = match + 1
    }
    emitDeletedUntil(gapDeleted.length)
    gapDeleted = []
    gapInserted = []
  }
  for (const op of ops) {
    for (let offset = 0; offset < op.count; offset++) {
      if (op.type === 'delete') gapDeleted.push(baselineIndex++)
      else if (op.type === 'insert') gapInserted.push(proposedIndex++)
      else {
        flushGap()
        lines.push({ kind: 'same', baseline: baselineIndex++, proposed: proposedIndex++ })
      }
    }
  }
  flushGap()
  return lines
}

function alignColumns(baselineHeader: readonly string[], proposedHeader: readonly string[]): TableRevisionLine[] | null {
  const ops = diffSequences(baselineHeader, proposedHeader)
  if (!ops) return null
  // 表头改名：同一空档里删、增的列数相等才按位置配对；数目不等时分不清哪列改名，按删加显示。
  const gapsWithEqualCounts = new Set<number>()
  {
    let baselineIndex = 0
    let deleted: number[] = []
    let inserted = 0
    const close = () => {
      if (deleted.length === inserted) deleted.forEach(index => gapsWithEqualCounts.add(index))
      deleted = []
      inserted = 0
    }
    for (const op of ops) {
      if (op.type === 'equal') { close(); baselineIndex += op.count; continue }
      if (op.type === 'delete') for (let offset = 0; offset < op.count; offset++) deleted.push(baselineIndex++)
      else inserted += op.count
    }
    close()
  }
  const columns = expandLines(ops, baseline => gapsWithEqualCounts.has(baseline))
    // 列只有“同一列”与增删两种：表头字改了的列，格内差异照常按格显示。
    .map(line => (line.kind === 'modified' ? { ...line, kind: 'same' as const } : line))

  const deletedHeaders = new Set(columns.flatMap(line => (line.kind === 'deleted' && line.baseline !== undefined ? [baselineHeader[line.baseline]] : [])))
  const movedColumn = columns.some(line => line.kind === 'inserted' && line.proposed !== undefined && deletedHeaders.has(proposedHeader[line.proposed]))
  if (movedColumn || !columns.some(line => line.kind === 'same')) return null
  return columns
}

export function alignTableRevision(baseline: TableTextGrid, proposed: TableTextGrid): TableRevisionAlignment | null {
  const [baselineHeader, proposedHeader] = [baseline[0], proposed[0]]
  if (!baselineHeader || !proposedHeader) return null
  const columns = alignColumns(baselineHeader, proposedHeader)
  if (!columns) return null

  const kept = columns.filter(line => line.kind === 'same')
  const rowKey = (row: readonly string[], side: 'baseline' | 'proposed') =>
    JSON.stringify(kept.map(line => row[line[side] ?? -1] ?? ''))
  const sameCellCount = (baselineRow: number, proposedRow: number) =>
    kept.filter(line => baseline[baselineRow]?.[line.baseline ?? -1] === proposed[proposedRow]?.[line.proposed ?? -1]).length

  // 表头行固定对表头行（GFM 表格必有表头）；正文行之间按行比较。
  const bodyOps = diffSequences(
    baseline.slice(1).map(row => rowKey(row, 'baseline')),
    proposed.slice(1).map(row => rowKey(row, 'proposed')),
  )
  if (!bodyOps) return null
  const bodyLines = expandLines(bodyOps, (baselineRow, proposedRow) =>
    sameCellCount(baselineRow + 1, proposedRow + 1) * 2 >= kept.length)
  const rows: TableRevisionLine[] = [
    { kind: rowKey(baselineHeader, 'baseline') === rowKey(proposedHeader, 'proposed') ? 'same' : 'modified', baseline: 0, proposed: 0 },
    ...bodyLines.map(line => ({
      kind: line.kind,
      ...(line.baseline === undefined ? {} : { baseline: line.baseline + 1 }),
      ...(line.proposed === undefined ? {} : { proposed: line.proposed + 1 }),
    })),
  ]
  return { rows, columns }
}

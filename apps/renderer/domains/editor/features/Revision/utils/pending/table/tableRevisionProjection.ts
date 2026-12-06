/**
 * 表格更新的 Pending 在原表内显示：只留一张表，改了字的格显示旧字删除线加新字，
 * 新增、删除的行列整行整列标出，并把行列登记进结构账本。
 *
 * 只改变编辑器里的显示投影：数据库仍是一条整表 Pending，整块接受、拒绝照旧交给后端；
 * 保存时由投影账本还原基线（先按结构账本整行整列去掉，再剥行内标记）。
 *
 * 关键约束：原表的表、行、格节点能沿用就沿用。去掉新增行列和行内标记后必须与原表节点完全相等，
 * 否则“未改的格照常编辑保存”不成立（以前的候选写法新建表格节点，表格 id 变空，打字后保存报冲突）。
 *
 * 对不准时返回 null，调用方继续用“旧表加新表”的整表显示：合并单元格、一格多个内容块、
 * 各行格数不一、列顺序互换、一列都配不上。
 */

import { Fragment, type Mark, type Node as ProseMirrorNode, type Schema } from 'prosemirror-model'
import type { Transaction } from 'prosemirror-state'

import { generateBlockId } from '../../../../../../../shared/utils/idUtils'
import type {
  TableCellAlignmentChange,
  TableRevisionStructure,
} from '../../../definitions/tableRevisionStructure'
import { alignTableRevision, type TableTextGrid } from '../../../functions/tableRevisionAlignment'
import { buildInsertedNodesForRichSegment } from '../../diffApplier'
import { linearizeNode } from '../../linearizeBlock'
import { computeRichDiff } from '../../richDiff'
import { cloneNodeWithRevisionMark, countInlineRevisionUnits } from '../../revisionInlineNodes'

export interface TableRevisionProjectionResult {
  diffStats: { insertCount: number; deleteCount: number }
  structure: TableRevisionStructure
}

interface ProjectedCell {
  cell: ProseMirrorNode
  insertCount: number
  deleteCount: number
}

/** 只有“一格一个内容块、没有合并单元格、各行格数相同”的表才能逐格对齐。 */
function readPlainGrid(rows: readonly ProseMirrorNode[]): ProseMirrorNode[][] | null {
  const grid: ProseMirrorNode[][] = []
  for (const row of rows) {
    const cells: ProseMirrorNode[] = []
    row.forEach(cell => cells.push(cell))
    const plain = cells.every(cell => cell.attrs.colspan === 1 && cell.attrs.rowspan === 1
      && cell.childCount === 1 && cell.firstChild?.type.name === 'tableCellContentBlock')
    if (!plain || cells.length === 0 || cells.length !== (grid[0]?.length ?? cells.length)) return null
    grid.push(cells)
  }
  return grid.length > 0 ? grid : null
}

const textGrid = (grid: ProseMirrorNode[][]): TableTextGrid =>
  grid.map(row => row.map(cell => linearizeNode(cell).plainText))

/** 整格标记：用于新增、删除的行列格。计数按整行整列算，不在格上计。 */
function markWhole(cell: ProseMirrorNode, mark: Mark): ProjectedCell {
  return { cell: cloneNodeWithRevisionMark(cell, mark), insertCount: 0, deleteCount: 0 }
}

/**
 * 同一格前后都在：内容块沿用原块（身份不变），格内按段落修订同一套比较规则做字符级差异。
 * 格属性沿用原格，只有对齐方式取提议的（Markdown 只表达对齐，列宽、样式不会出现在提议里）。
 */
function projectPairedCell(baseline: ProseMirrorNode, proposed: ProseMirrorNode, insertMark: Mark, deleteMark: Mark): ProjectedCell {
  const attrs = { ...baseline.attrs, align: proposed.attrs.align ?? null }
  const baselineBlock = baseline.firstChild
  const proposedBlock = proposed.firstChild
  if (!baselineBlock || !proposedBlock) throw new Error('表格单元格缺少内容块')
  const richDiff = computeRichDiff(linearizeNode(baseline).spans, linearizeNode(proposed).spans)
  if (richDiff.stats.insertCount === 0 && richDiff.stats.deleteCount === 0) {
    return { cell: baseline.type.create(attrs, baseline.content, baseline.marks), insertCount: 0, deleteCount: 0 }
  }

  const schema: Schema = baselineBlock.type.schema
  const inline: ProseMirrorNode[] = []
  let offset = 0
  for (const segment of richDiff.segments) {
    if (segment.type === 'insert') {
      const semanticMarks = (segment.marks ?? []).flatMap(name => {
        const markType = schema.marks[name]
        return markType ? [markType.create()] : []
      })
      inline.push(...buildInsertedNodesForRichSegment(schema, segment, [...semanticMarks, insertMark]))
      continue
    }
    // 比较单元数不等于文档位置：文字按 UTF-16 长度，公式、引用等原子节点占 1。
    const size = segment.documentSize ?? segment.text.length
    baselineBlock.content.cut(offset, offset + size).forEach(node => {
      inline.push(segment.type === 'delete' ? node.mark(deleteMark.addToSet(node.marks)) : node)
    })
    offset += size
  }

  // 原格里有差异协议不认识的行内节点（线性化时被跳过）时，片段长度对不上文档位置，字符级落点不可信：
  // 这一格改为“旧内容整格删除线 + 新内容整格新增”，不丢任何节点。
  if (offset !== baselineBlock.content.size) {
    const replaced = [
      ...markWhole(baseline, deleteMark).cell.firstChild?.children ?? [],
      ...markWhole(proposed, insertMark).cell.firstChild?.children ?? [],
    ]
    const cell = baseline.type.create(attrs, baselineBlock.copy(Fragment.fromArray(replaced)), baseline.marks)
    return { cell, insertCount: countInlineRevisionUnits(proposedBlock) > 0 ? 1 : 0, deleteCount: countInlineRevisionUnits(baselineBlock) > 0 ? 1 : 0 }
  }
  return {
    cell: baseline.type.create(attrs, baselineBlock.copy(Fragment.fromArray(inline)), baseline.marks),
    insertCount: richDiff.stats.insertCount,
    deleteCount: richDiff.stats.deleteCount,
  }
}

/**
 * 占位空格的内容块必须显式给新 id：createAndFill 取的是 schema 默认 id，同一张表里两个占位格会重名。
 * 重名会让 UniqueIds 在下一次编辑时改占位格（只读格）的 id，结构锁把整条修复事务拦下，
 * 文档里别处新段落的重名也就一起修不成。
 */
function emptyCellLike(template: ProseMirrorNode): ProseMirrorNode {
  const templateBlock = template.firstChild
  if (!templateBlock) throw new Error('表格单元格缺少内容块')
  const block = templateBlock.type.create({ ...templateBlock.attrs, id: generateBlockId() })
  return template.type.create({ ...template.attrs, colwidth: null, align: null, style: null }, block)
}

export function projectTableRevisionInTr(
  tr: Transaction,
  rootBlockPos: number,
  proposedRows: readonly ProseMirrorNode[],
  revisionId: string,
): TableRevisionProjectionResult | null {
  const rootBlock = tr.doc.nodeAt(rootBlockPos)
  const baselineTable = rootBlock?.firstChild
  const revisionMarkType = tr.doc.type.schema.marks.revisionMark
  if (!rootBlock || rootBlock.type.name !== 'rootBlock' || rootBlock.childCount !== 1
    || baselineTable?.type.name !== 'table' || !revisionMarkType) return null

  const baselineRows: ProseMirrorNode[] = []
  baselineTable.forEach(row => baselineRows.push(row))
  const baselineGrid = readPlainGrid(baselineRows)
  const proposedGrid = readPlainGrid(proposedRows)
  if (!baselineGrid || !proposedGrid) return null
  const alignment = alignTableRevision(textGrid(baselineGrid), textGrid(proposedGrid))
  if (!alignment) return null

  const insertMark = revisionMarkType.create({ revisionId, changeType: 'insert', source: 'ai' })
  const deleteMark = revisionMarkType.create({ revisionId, changeType: 'delete', source: 'ai' })
  const alignmentChanges: TableCellAlignmentChange[] = []

  const projectedCells: ProjectedCell[][] = alignment.rows.map((rowLine, rowIndex) => alignment.columns.map((columnLine, columnIndex) => {
    const baselineCell = rowLine.baseline !== undefined && columnLine.baseline !== undefined
      ? baselineGrid[rowLine.baseline]?.[columnLine.baseline] : undefined
    const proposedCell = rowLine.proposed !== undefined && columnLine.proposed !== undefined
      ? proposedGrid[rowLine.proposed]?.[columnLine.proposed] : undefined
    const deleted = rowLine.kind === 'deleted' || columnLine.kind === 'deleted'
    const inserted = rowLine.kind === 'inserted' || columnLine.kind === 'inserted'
    // 删除的行与新增的列交叉处（或反过来）两边都没有格：补一个空格占位，它随行或列一起被去掉。
    if (deleted && inserted) return { cell: emptyCellLike(baselineCell ?? proposedCell ?? baselineGrid[0][0]), insertCount: 0, deleteCount: 0 }
    if (deleted) {
      if (!baselineCell) throw new Error('表格对齐错误：删除的格缺少原格')
      return markWhole(baselineCell, deleteMark)
    }
    if (inserted) {
      if (!proposedCell) throw new Error('表格对齐错误：新增的格缺少提议格')
      return markWhole(proposedCell, insertMark)
    }
    if (!baselineCell || !proposedCell) throw new Error('表格对齐错误：同一格缺少原格或提议格')
    const projected = projectPairedCell(baselineCell, proposedCell, insertMark, deleteMark)
    if ((baselineCell.attrs.align ?? null) !== (proposedCell.attrs.align ?? null)) {
      alignmentChanges.push({ row: rowIndex, column: columnIndex, baselineAlign: baselineCell.attrs.align ?? null })
    }
    return projected
  }))

  const rows = alignment.rows.map((rowLine, rowIndex) => {
    const template = rowLine.baseline !== undefined ? baselineRows[rowLine.baseline] : proposedRows[rowLine.proposed ?? -1]
    if (!template) throw new Error('表格对齐错误：缺少行')
    return template.type.create(template.attrs, projectedCells[rowIndex].map(projected => projected.cell), template.marks)
  })

  const structure: TableRevisionStructure = {
    rowCount: rows.length,
    columnCount: alignment.columns.length,
    insertedRows: alignment.rows.flatMap((line, index) => (line.kind === 'inserted' ? [index] : [])),
    deletedRows: alignment.rows.flatMap((line, index) => (line.kind === 'deleted' ? [index] : [])),
    insertedColumns: alignment.columns.flatMap((line, index) => (line.kind === 'inserted' ? [index] : [])),
    deletedColumns: alignment.columns.flatMap((line, index) => (line.kind === 'deleted' ? [index] : [])),
    alignmentChanges,
  }

  // 计数口径与段落修订一致，按“处”计：格内每段增删一处，整行、整列的增删各一处（不论里面有几个字），
  // 对齐改了的列各计一增一删（只改对齐时没有文字差异，不计数块头会显示 +0 −0，修订也不会登记）。
  const cellChanges = projectedCells.flat().reduce((sum, cell) => ({
    insertCount: sum.insertCount + cell.insertCount, deleteCount: sum.deleteCount + cell.deleteCount,
  }), { insertCount: 0, deleteCount: 0 })
  const alignedColumns = new Set(alignmentChanges.map(change => change.column)).size
  const diffStats = {
    insertCount: cellChanges.insertCount + structure.insertedRows.length + structure.insertedColumns.length + alignedColumns,
    deleteCount: cellChanges.deleteCount + structure.deletedRows.length + structure.deletedColumns.length + alignedColumns,
  }
  // 提议与原表完全一致：不动文档，由调用方按“内容无差异”处理，不登记修订。
  if (diffStats.insertCount === 0 && diffStats.deleteCount === 0) return { diffStats, structure }

  // 表格节点沿用原表（id、表头开关、样式、宽表开关都不变），只换行。
  tr.replaceWith(rootBlockPos + 1, rootBlockPos + 1 + baselineTable.nodeSize, baselineTable.copy(Fragment.from(rows)))
  return { diffStats, structure }
}

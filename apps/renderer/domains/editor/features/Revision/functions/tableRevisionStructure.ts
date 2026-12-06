import { Fragment, type Node as ProseMirrorNode, type ResolvedPos } from '@tiptap/pm/model'

import type { TableRevisionStructure } from '../definitions/tableRevisionStructure'

/**
 * 结构账本的读取规则（纯函数）：按账本整行整列去掉、写回原对齐，判断某格是不是“结构改动”。
 * 行内修订标记的剥离仍由 revisionProjectionBaseline 负责，这里只处理行列这一层。
 */

export const TABLE_REVISION_SHAPE_CONFLICT = '表格的行列与修订显示时不一致，已保留本地内容，请先处理该修订。'

/** 当前表格形状是否仍是账本记录时的样子；修订期间结构被锁住，不一致说明有未经锁的改动。 */
export function tableMatchesRevisionStructure(table: ProseMirrorNode, structure: TableRevisionStructure): boolean {
  if (table.type.name !== 'table' || table.childCount !== structure.rowCount) return false
  let matches = true
  table.forEach(row => { if (row.childCount !== structure.columnCount) matches = false })
  return matches
}

/**
 * 新增或删除的行列里的格：修订期间只读，整行整列一起接受或拒绝。
 * placeholder 是删除的行与新增的列（或反过来）交叉处补的空格，两边的表里都没有它。
 */
export type StructuralTableCellKind = 'insert' | 'delete' | 'placeholder'

export function structuralTableCellKind(structure: TableRevisionStructure, row: number, column: number): StructuralTableCellKind | null {
  const inserted = structure.insertedRows.includes(row) || structure.insertedColumns.includes(column)
  const deleted = structure.deletedRows.includes(row) || structure.deletedColumns.includes(column)
  if (inserted && deleted) return 'placeholder'
  if (inserted) return 'insert'
  return deleted ? 'delete' : null
}

export function isStructuralTableCell(structure: TableRevisionStructure, row: number, column: number): boolean {
  return structuralTableCellKind(structure, row, column) !== null
}

/**
 * baseline：去掉新增的行列、写回原对齐，得到原表的行列形状；
 * preview：去掉删除的行列，得到提议的行列形状。
 * 行内标记不在这里处理，调用方随后统一剥离。
 */
export function dropTableRevisionStructure(
  table: ProseMirrorNode,
  mode: 'baseline' | 'preview',
  structure: TableRevisionStructure,
): ProseMirrorNode {
  if (!tableMatchesRevisionStructure(table, structure)) throw new Error(TABLE_REVISION_SHAPE_CONFLICT)
  const droppedRows = new Set(mode === 'baseline' ? structure.insertedRows : structure.deletedRows)
  const droppedColumns = new Set(mode === 'baseline' ? structure.insertedColumns : structure.deletedColumns)
  const baselineAlign = new Map<string, string | null>(mode === 'baseline'
    ? structure.alignmentChanges.map(change => [`${change.row}:${change.column}`, change.baselineAlign])
    : [])
  const rows: ProseMirrorNode[] = []
  table.forEach((row, _offset, rowIndex) => {
    if (droppedRows.has(rowIndex)) return
    const cells: ProseMirrorNode[] = []
    row.forEach((cell, _cellOffset, columnIndex) => {
      if (droppedColumns.has(columnIndex)) return
      const key = `${rowIndex}:${columnIndex}`
      cells.push(baselineAlign.has(key)
        ? cell.type.create({ ...cell.attrs, align: baselineAlign.get(key) ?? null }, cell.content, cell.marks)
        : cell)
    })
    rows.push(row.copy(Fragment.from(cells)))
  })
  return table.copy(Fragment.from(rows))
}

/** 账本里还有行列增删或对齐变化：表格内即使没有行内标记，修订也没处理完。 */
export function hasTableRevisionStructureChanges(structure: TableRevisionStructure): boolean {
  return structure.insertedRows.length + structure.deletedRows.length + structure.insertedColumns.length
    + structure.deletedColumns.length + structure.alignmentChanges.length > 0
}

/** 位置是否落在该修订根块表格里一个新增或删除的行列格内。 */
export function isInsideStructuralTableCell(position: ResolvedPos, blockId: string, structure: TableRevisionStructure): boolean {
  // 深度：doc(0) > rootBlock(1) > table(2) > tableRow(3) > cell(4)
  if (position.depth < 4 || position.node(1).attrs.id !== blockId || position.node(2).type.name !== 'table') return false
  return isStructuralTableCell(structure, position.index(2), position.index(3))
}

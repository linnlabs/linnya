import { Extension, type Editor } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state'
import { Mapping } from '@tiptap/pm/transform'
import { Decoration, DecorationSet } from '@tiptap/pm/view'

import { EDITOR_EPHEMERAL_TRANSACTION_META } from '../../../core/transactions/editorTransactionMeta'
import type { TableRevisionStructure } from '../definitions/tableRevisionStructure'
import { getRevisionState } from '../store/revisionState'
import { isStructuralTableCell, structuralTableCellKind, tableMatchesRevisionStructure } from '../functions/tableRevisionStructure'

/**
 * 带待定修订的表格：锁住结构，并把新增、删除的行列画出来。
 *
 * 为什么要锁：保存时由投影账本还原原表（结构账本按行号列号去掉新增行列），
 * 修订期间行数列数一变，账本就对不上，保存只能报冲突。以前只靠“界面上有修订头时隐藏行列柄”，
 * 最后一格按 Tab 自动加行、粘贴撑大表格都绕得过去。这里按文档判断，所有入口一起拦。
 *
 * 新增、删除的行列里的格也只读：新增行在还原原表时整行去掉，在里面打的字会悄悄丢失。
 * 改了字的格和没改的格照常能打字。
 *
 * 显示投影、文档装载、虚拟化等不代表用户编辑的事务（带 ephemeral 标记）不受限制。
 */

const tableRevisionStructureKey = new PluginKey<DecorationSet>('tableRevisionStructure')

/** 投影账本更新后发出：让装饰与锁按最新账本重建。 */
export const TABLE_REVISION_STRUCTURE_REFRESH_META = 'tableRevisionStructureRefresh'

/** 待定表格根块上的装饰只用作索引：记下块 ID，锁检查时据此找到这张表；行列账本仍从投影账本读。 */
interface PendingTableSpec {
  pendingTableBlockId: string
}

function readPendingTableBlockId(spec: unknown): string | null {
  if (typeof spec !== 'object' || spec === null || !('pendingTableBlockId' in spec)) return null
  const id: unknown = spec.pendingTableBlockId
  return typeof id === 'string' ? id : null
}

/** 投影账本里这张表的行列账本；表格形状已与账本不符时视为没有账本（只锁结构，不再判断只读格）。 */
function readLiveStructure(editor: Editor, blockId: string, table: ProseMirrorNode): TableRevisionStructure | undefined {
  const structure = getRevisionState(editor).projections.get(blockId)?.tableStructure
  return structure && tableMatchesRevisionStructure(table, structure) ? structure : undefined
}

function decorateStructure(decorations: Decoration[], table: ProseMirrorNode, tablePos: number, structure: TableRevisionStructure): void {
  table.forEach((row, rowOffset, rowIndex) => {
    const rowPos = tablePos + 1 + rowOffset
    if (structure.insertedRows.includes(rowIndex)) decorations.push(Decoration.node(rowPos, rowPos + row.nodeSize, { class: 'revision-table-row--insert' }))
    if (structure.deletedRows.includes(rowIndex)) decorations.push(Decoration.node(rowPos, rowPos + row.nodeSize, { class: 'revision-table-row--delete' }))
    row.forEach((cell, cellOffset, columnIndex) => {
      const kind = structuralTableCellKind(structure, rowIndex, columnIndex)
      const alignChanged = structure.alignmentChanges.some(change => change.row === rowIndex && change.column === columnIndex)
      if (!kind && !alignChanged) return
      const cellPos = rowPos + 1 + cellOffset
      const classes = [kind ? `revision-table-cell--${kind}` : '', alignChanged ? 'revision-table-cell--align' : ''].filter(Boolean)
      decorations.push(Decoration.node(cellPos, cellPos + cell.nodeSize, { class: classes.join(' ') }))
    })
  })
}

/**
 * 从投影账本建立装饰。`requireFreshProjection` 用于刚装载的文档：账本可能还是上一份快照的，
 * 只认与投影结果完全相同的表，等新快照投影完成后再按账本重建。
 */
function buildDecorations(editor: Editor, doc: ProseMirrorNode, requireFreshProjection: boolean): DecorationSet {
  const { projections } = getRevisionState(editor)
  if (projections.size === 0) return DecorationSet.empty
  const decorations: Decoration[] = []
  doc.forEach((root, rootPos) => {
    const id: unknown = root.attrs.id
    const entry = typeof id === 'string' ? projections.get(id) : undefined
    const table = root.firstChild
    if (!entry || typeof id !== 'string' || table?.type.name !== 'table') return
    if (requireFreshProjection && !root.eq(entry.projected)) return
    const spec: PendingTableSpec = { pendingTableBlockId: id }
    decorations.push(Decoration.node(rootPos, rootPos + root.nodeSize, {}, spec))
    const structure = readLiveStructure(editor, id, table)
    if (structure) decorateStructure(decorations, table, rootPos + 1, structure)
  })
  return DecorationSet.create(doc, decorations)
}

function sameShape(before: ProseMirrorNode, after: ProseMirrorNode): boolean {
  if (before.childCount !== after.childCount) return false
  for (let index = 0; index < before.childCount; index++) {
    if (before.child(index).childCount !== after.child(index).childCount) return false
  }
  return true
}

/** 新增、删除的行列格内容不能变；未改与改了字的格不限制。 */
function structuralCellsUnchanged(before: ProseMirrorNode, after: ProseMirrorNode, structure: TableRevisionStructure): boolean {
  for (let row = 0; row < before.childCount; row++) {
    for (let column = 0; column < before.child(row).childCount; column++) {
      if (!isStructuralTableCell(structure, row, column)) continue
      if (!before.child(row).child(column).eq(after.child(row).child(column))) return false
    }
  }
  return true
}

/** 这次事务是否改了某张待定表格的结构或只读格。被删掉整块属于本地草稿，允许。 */
function violatesPendingTable(editor: Editor, tr: Transaction, state: EditorState, decorations: DecorationSet): boolean {
  for (const decoration of decorations.find(undefined, undefined, spec => readPendingTableBlockId(spec) !== null)) {
    const blockId = readPendingTableBlockId(decoration.spec)
    const before = state.doc.nodeAt(decoration.from)
    if (!blockId || !before) continue
    const mapped = tr.mapping.mapResult(decoration.from, 1)
    const after = mapped.deleted ? null : tr.doc.nodeAt(mapped.pos)
    if (!after || after === before || after.attrs.id !== blockId) continue
    const [beforeTable, afterTable] = [before.firstChild, after.firstChild]
    if (beforeTable?.type.name !== 'table' || afterTable?.type.name !== 'table') continue
    if (!sameShape(beforeTable, afterTable)) return true
    const structure = readLiveStructure(editor, blockId, beforeTable)
    if (structure && !structuralCellsUnchanged(beforeTable, afterTable, structure)) return true
  }
  return false
}

export const TableRevisionStructureExtension = Extension.create({
  name: 'tableRevisionStructure',

  addProseMirrorPlugins() {
    const editor = this.editor
    return [
      new Plugin<DecorationSet>({
        key: tableRevisionStructureKey,
        state: {
          init: (_config, state) => buildDecorations(editor, state.doc, true),
          apply: (tr, decorations, _oldState, newState) => {
            if (tr.getMeta(TABLE_REVISION_STRUCTURE_REFRESH_META) || tr.getMeta('pendingRevisionApply')) {
              return buildDecorations(editor, newState.doc, false)
            }
            // prosemirror-state 与 prosemirror-view 解析到不同的 prosemirror-transform 版本，按 view 的 Mapping 重建一次。
            if (!tr.docChanged) return decorations
            // setNodeMarkup 改属性（删批注、换背景色、调对齐）会重建节点并丢掉上面的装饰，
            // 锁也就跟着失效；只要有装饰丢失就按账本重建，不要求每个改属性的入口换写法。
            let lost = false
            const mapped = decorations.map(new Mapping(tr.mapping.maps), tr.doc, { onRemove: () => { lost = true } })
            return lost ? buildDecorations(editor, newState.doc, false) : mapped
          },
        },
        props: {
          decorations: state => tableRevisionStructureKey.getState(state) ?? DecorationSet.empty,
        },
        filterTransaction: (tr, state) => {
          if (!tr.docChanged || tr.getMeta(EDITOR_EPHEMERAL_TRANSACTION_META)) return true
          const decorations = tableRevisionStructureKey.getState(state)
          if (!decorations || decorations === DecorationSet.empty) return true
          const blocked = violatesPendingTable(editor, tr, state, decorations)
          if (blocked) console.info('[TableRevisionStructure] 已拦截：待定修订的表格不能改行列或改新增、删除的行列')
          return !blocked
        },
      }),
    ]
  },
})

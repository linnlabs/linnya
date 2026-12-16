import type { Editor } from '@tiptap/core'
import type { Node as ProseMirrorNode } from 'prosemirror-model'
import type { Transaction } from 'prosemirror-state'

import { cloneNodeWithRevisionMark, countInlineRevisionUnits } from '../revisionInlineNodes'
import { markWholeBlockAsInsert, markWholeBlockAsInsertInTr } from './pendingRevisionHelpers'
import { markPendingRevisionProjectionTransaction } from '../../../../core/transactions/editorTransactionMeta'
import { generateRootBlockId } from '../../../../../../shared/utils/idUtils'

export interface ReplaceRootBlockWithTableResult {
  success: boolean
  reason?: string
}

export interface ReplaceRootBlockWithTableInTrResult {
  success: boolean
  reason?: string
}

export interface ApplyTableUpdateWithHistoryResult {
  success: boolean
  newTableBlockPos?: number
  diffStats?: { insertCount: number; deleteCount: number }
  reason?: string
}

function buildHistoryBlockWithDeleteMark(
  rootBlockNode: ProseMirrorNode,
  revisionId: string,
  historyBlockId: string,
  schema: Editor['state']['schema']
) {
  const revisionMarkType = schema.marks.revisionMark
  const rootBlockType = schema.nodes.rootBlock

  if (!revisionMarkType || !rootBlockType) {
    return null
  }

  const deleteMark = revisionMarkType.create({
    revisionId,
    changeType: 'delete',
    source: 'ai',
  })

  const historyContent: ProseMirrorNode[] = []
  rootBlockNode.content.forEach((child) => {
    historyContent.push(cloneNodeWithRevisionMark(child, deleteMark) as ProseMirrorNode)
  })

  return rootBlockType.create(
    // 批注只归正式根块：两块都带会显示两份，删掉其中一份后历史块对不上账本，文档无法保存。
    { ...rootBlockNode.attrs, id: historyBlockId, annotations: [] },
    historyContent
  )
}

function buildRootBlockWithTable(
  rootBlockNode: ProseMirrorNode,
  rows: ProseMirrorNode[],
  schema: Editor['state']['schema']
) {
  const { rootBlock: rootBlockType, table: tableType } = schema.nodes
  if (!rootBlockType || !tableType) {
    return null
  }

  return rootBlockType.create(
    { ...rootBlockNode.attrs },
    // 编号必须在登记投影账本之前给定：留空会在用户首次编辑时被补发，与账本对不上，文档无法保存。
    tableType.create({ id: generateRootBlockId() }, rows)
  )
}

export function replaceRootBlockWithTable(
  editor: Editor,
  rootBlockPos: number,
  rows: ProseMirrorNode[]
): ReplaceRootBlockWithTableResult {
  const { state, view } = editor
  const rootBlockNode = state.doc.nodeAt(rootBlockPos)
  const tableType = state.schema.nodes.table

  if (!rootBlockNode || rootBlockNode.type.name !== 'rootBlock') {
    return {
      success: false,
      reason: '未找到有效的 rootBlock',
    }
  }

  if (!tableType || rows.length === 0) {
    return {
      success: false,
      reason: '表格节点或 rows 不可用',
    }
  }

  const newRootBlock = buildRootBlockWithTable(rootBlockNode, rows, state.schema)
  if (!newRootBlock) {
    return {
      success: false,
      reason: 'schema 缺少 rootBlock 节点',
    }
  }

  const tr = state.tr.replaceWith(
    rootBlockPos,
    rootBlockPos + rootBlockNode.nodeSize,
    newRootBlock
  )
  markPendingRevisionProjectionTransaction(tr)
  view.dispatch(tr)

  return { success: true }
}

export function replaceRootBlockWithTableInTr(
  tr: Transaction,
  rootBlockPos: number,
  rows: ProseMirrorNode[]
): ReplaceRootBlockWithTableInTrResult {
  const rootBlockNode = tr.doc.nodeAt(rootBlockPos)
  const tableType = tr.doc.type.schema.nodes.table

  if (!rootBlockNode || rootBlockNode.type.name !== 'rootBlock') {
    return {
      success: false,
      reason: '未找到有效的 rootBlock',
    }
  }

  if (!tableType || rows.length === 0) {
    return {
      success: false,
      reason: '表格节点或 rows 不可用',
    }
  }

  const newRootBlock = buildRootBlockWithTable(rootBlockNode, rows, tr.doc.type.schema)
  if (!newRootBlock) {
    return {
      success: false,
      reason: 'schema 缺少 rootBlock 节点',
    }
  }

  tr.replaceWith(
    rootBlockPos,
    rootBlockPos + rootBlockNode.nodeSize,
    newRootBlock
  )

  return { success: true }
}

export function applyTableUpdateWithHistory(
  editor: Editor,
  rootBlockPos: number,
  rows: ProseMirrorNode[],
  revisionId: string,
  historyBlockId = `history-${revisionId}-${Date.now()}`
): ApplyTableUpdateWithHistoryResult {
  const { state, view } = editor
  const rootBlockNode = state.doc.nodeAt(rootBlockPos)
  const tableType = state.schema.nodes.table

  if (!rootBlockNode || rootBlockNode.type.name !== 'rootBlock') {
    return {
      success: false,
      reason: '未找到有效的 rootBlock',
    }
  }

  if (!tableType || rows.length === 0) {
    return {
      success: false,
      reason: 'schema 缺少表格或修订标记节点，或 rows 为空',
    }
  }

  const newRootBlock = buildRootBlockWithTable(rootBlockNode, rows, state.schema)
  if (!newRootBlock) {
    return {
      success: false,
      reason: 'schema 缺少 rootBlock 节点',
    }
  }

  const historyBlock = buildHistoryBlockWithDeleteMark(
    rootBlockNode,
    revisionId,
    historyBlockId,
    state.schema
  )
  if (!historyBlock) {
    return {
      success: false,
      reason: 'schema 缺少 history block 所需节点',
    }
  }

  const tr = state.tr
  tr.insert(rootBlockPos, historyBlock)

  const newTableBlockPos = rootBlockPos + historyBlock.nodeSize
  tr.replaceWith(
    newTableBlockPos,
    newTableBlockPos + rootBlockNode.nodeSize,
    newRootBlock
  )

  markPendingRevisionProjectionTransaction(tr)
  view.dispatch(tr)

  const { insertCount } = markWholeBlockAsInsert(editor, newTableBlockPos, revisionId)
  return {
    success: true,
    newTableBlockPos,
    // 与下方 InTr 版本同一口径：历史块画了删除线的旧内容计入删除数。
    diffStats: { insertCount, deleteCount: countInlineRevisionUnits(historyBlock) },
  }
}

export function applyTableUpdateWithHistoryInTr(
  tr: Transaction,
  rootBlockPos: number,
  rows: ProseMirrorNode[],
  revisionId: string,
  historyBlockId = `history-${revisionId}-${Date.now()}`
): ApplyTableUpdateWithHistoryResult {
  const rootBlockNode = tr.doc.nodeAt(rootBlockPos)
  const tableType = tr.doc.type.schema.nodes.table

  if (!rootBlockNode || rootBlockNode.type.name !== 'rootBlock') {
    return {
      success: false,
      reason: '未找到有效的 rootBlock',
    }
  }

  if (!tableType || rows.length === 0) {
    return {
      success: false,
      reason: 'schema 缺少表格节点，或 rows 为空',
    }
  }

  const newRootBlock = buildRootBlockWithTable(rootBlockNode, rows, tr.doc.type.schema)
  if (!newRootBlock) {
    return {
      success: false,
      reason: 'schema 缺少 rootBlock 节点',
    }
  }

  const historyBlock = buildHistoryBlockWithDeleteMark(
    rootBlockNode,
    revisionId,
    historyBlockId,
    tr.doc.type.schema
  )
  if (!historyBlock) {
    return {
      success: false,
      reason: 'schema 缺少 history block 所需节点',
    }
  }

  tr.insert(rootBlockPos, historyBlock)

  const newTableBlockPos = rootBlockPos + historyBlock.nodeSize
  tr.replaceWith(
    newTableBlockPos,
    newTableBlockPos + rootBlockNode.nodeSize,
    newRootBlock
  )

  const { insertCount } = markWholeBlockAsInsertInTr(tr, newTableBlockPos, revisionId)
  return {
    success: true,
    newTableBlockPos,
    // 历史块里的旧内容全部画了删除线，要和新表的新增用同一种单位（行内单元）计入删除数；
    // 否则块头与文档合计只有“+”，读者看不出这次改写同时去掉了多少旧内容。原块为空时自然为 0。
    diffStats: { insertCount, deleteCount: countInlineRevisionUnits(historyBlock) },
  }
}

export function applyTableInsertInTr(
  tr: Transaction,
  rootBlockPos: number,
  rows: ProseMirrorNode[],
  revisionId: string
): ApplyTableUpdateWithHistoryResult {
  const replaceResult = replaceRootBlockWithTableInTr(tr, rootBlockPos, rows)
  if (!replaceResult.success) {
    return replaceResult
  }

  return {
    success: true,
    newTableBlockPos: rootBlockPos,
    diffStats: markWholeBlockAsInsertInTr(tr, rootBlockPos, revisionId),
  }
}

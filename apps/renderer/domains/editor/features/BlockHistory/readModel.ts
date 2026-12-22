import { computed, type ComputedRef } from 'vue'
import type { BlockVersionHandleSummary } from './definitions/blockVersionHandleSummary'
import { readBlockVersionHandleSummary } from './functions/readBlockVersionHandleSummary'
import { readHistoryModeBlockIds } from './functions/readHistoryModeBlockIds'
import { useBlockHistory } from './runtime'

/**
 * 块历史 feature 的只读运行态。
 *
 * 中文说明：Stage 3 的 BlockChromeHost 需要知道“哪些块因为历史模式必须保持 chrome”。
 * 面板状态按文档隔离，这里只读取当前文档那一份，避免 Host 直接依赖 History UI 组件或遍历 DOM。
 */
export function useHistoryModeRootBlockIds(
  documentNodeId: ComputedRef<string | null | undefined>
): ComputedRef<string[]> {
  const store = useBlockHistory()

  return computed(() => {
    const currentDocumentNodeId = documentNodeId.value?.trim()
    if (!currentDocumentNodeId) return []
    return readHistoryModeBlockIds(store.uiStateByDocument.value[currentDocumentNodeId] ?? {})
  })
}

/**
 * 块历史版本入口的只读摘要。
 *
 * 中文说明：这是 Stage 3 left-handle 迁移的窄出口；
 * Host 按当前文档和 blockId 读取展示摘要，不直接依赖 History store 内部结构。
 */
export function useBlockVersionHandleSummary(
  documentNodeId: ComputedRef<string | null | undefined>,
  blockId: ComputedRef<string | null | undefined>
): ComputedRef<BlockVersionHandleSummary> {
  const store = useBlockHistory()

  return computed(() => {
    const currentDocumentNodeId = documentNodeId.value?.trim()
    const currentBlockId = blockId.value?.trim()
    if (!currentDocumentNodeId || !currentBlockId) return readBlockVersionHandleSummary([])

    return readBlockVersionHandleSummary(store.getVersions(currentDocumentNodeId, currentBlockId))
  })
}

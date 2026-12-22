import { computed, type ComputedRef } from 'vue'
import { useFileStore } from '@/app/active-document'
import { useHistoryModeRootBlockIds } from '../../../features/BlockHistory/readModel'

/**
 * 块历史模式对应的 active chrome 来源。
 *
 * 中文说明：历史模式可能让块在视口外也保持交互 UI，因此 Host 需要把它作为独立来源记录。
 * 面板状态按文档隔离，这里只取当前文档处于历史模式的块。
 */
export function useBlockHistoryChromeSource(): ComputedRef<string[]> {
  const fileStore = useFileStore()
  const documentNodeId = computed(() => fileStore.currentFilePath || '')
  return useHistoryModeRootBlockIds(documentNodeId)
}

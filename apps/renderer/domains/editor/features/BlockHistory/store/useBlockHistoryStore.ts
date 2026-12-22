import { ref, computed } from 'vue';
import type { BlockVersion } from '@/shared/ipc/blockHistoryGateway';
import type { BlockHistoryUiState, HistoryViewMode } from '../definitions/blockHistory';
import { getDefaultUiState } from '../functions/createDefaultBlockHistoryUiState';

function createBlockHistoryState() {
  // 整份状态先按文档分份，再按段落保存；两篇文档复制出相同段落 ID 时不会串历史和面板状态。
  const versionsByDocument = ref<Record<string, Record<string, BlockVersion[]>>>({});
  const uiStateByDocument = ref<Record<string, Record<string, BlockHistoryUiState>>>({});
  // 文档会话关闭清理后递增，在途读取返回时据此丢弃，避免把已释放的状态重新写回来。
  const documentGenerations = new Map<string, number>();
  const hasAnyHistoryMode = computed(() =>
    Object.values(uiStateByDocument.value).some(byBlock =>
      Object.values(byBlock).some(s => s.mode !== 'none')
    )
  );

  function ensureDocumentVersions(documentNodeId: string): Record<string, BlockVersion[]> {
    const existing = versionsByDocument.value[documentNodeId];
    if (existing) return existing;
    const created: Record<string, BlockVersion[]> = {};
    versionsByDocument.value[documentNodeId] = created;
    return created;
  }

  function ensureDocumentUiState(documentNodeId: string): Record<string, BlockHistoryUiState> {
    const existing = uiStateByDocument.value[documentNodeId];
    if (existing) return existing;
    const created: Record<string, BlockHistoryUiState> = {};
    uiStateByDocument.value[documentNodeId] = created;
    return created;
  }

  function ensureBlockUiState(documentNodeId: string, blockId: string): BlockHistoryUiState {
    const documentUiState = ensureDocumentUiState(documentNodeId);
    if (!documentUiState[blockId]) {
      documentUiState[blockId] = getDefaultUiState();
    }
    return documentUiState[blockId];
  }

  function setVersions(documentNodeId: string, blockId: string, versions: BlockVersion[]): void {
    ensureDocumentVersions(documentNodeId)[blockId] = versions;
  }

  function prependVersion(documentNodeId: string, blockId: string, version: BlockVersion): void {
    const documentVersions = ensureDocumentVersions(documentNodeId);
    if (!documentVersions[blockId]) documentVersions[blockId] = [];
    documentVersions[blockId].unshift(version);
  }

  function setUiState(documentNodeId: string, blockId: string, state: BlockHistoryUiState): void {
    ensureDocumentUiState(documentNodeId)[blockId] = state;
  }

  function setLoading(documentNodeId: string, blockId: string, loading: boolean): void {
    ensureBlockUiState(documentNodeId, blockId).isLoading = loading;
  }

  function hasVersions(documentNodeId: string, blockId: string): boolean {
    const documentVersions = versionsByDocument.value[documentNodeId];
    return Boolean(documentVersions) && Object.prototype.hasOwnProperty.call(documentVersions, blockId);
  }

  function getVersions(documentNodeId: string, blockId: string): BlockVersion[] {
    return versionsByDocument.value[documentNodeId]?.[blockId] || [];
  }

  function getUiState(documentNodeId: string, blockId: string): BlockHistoryUiState {
    return uiStateByDocument.value[documentNodeId]?.[blockId] || getDefaultUiState();
  }

  function setViewMode(documentNodeId: string, blockId: string, mode: HistoryViewMode): void {
    const previous = ensureBlockUiState(documentNodeId, blockId);
    // 确保响应式更新
    ensureDocumentUiState(documentNodeId)[blockId] = {
      ...previous,
      mode,
    };
  }

  function selectVersion(documentNodeId: string, blockId: string, versionId: string): void {
    const previous = ensureBlockUiState(documentNodeId, blockId);
    // 确保响应式更新
    ensureDocumentUiState(documentNodeId)[blockId] = {
      ...previous,
      selectedVersionId: versionId,
    };
  }

  function exitHistoryMode(documentNodeId: string, blockId: string): void {
    const current = uiStateByDocument.value[documentNodeId]?.[blockId];
    if (current) {
      uiStateByDocument.value[documentNodeId][blockId] = {
        ...current,
        mode: 'none',
        selectedVersionId: undefined,
      };
    }
  }

  function clearBlockHistory(documentNodeId: string, blockId: string): void {
    delete versionsByDocument.value[documentNodeId]?.[blockId];
    delete uiStateByDocument.value[documentNodeId]?.[blockId];
  }

  function getDocumentGeneration(documentNodeId: string): number {
    return documentGenerations.get(documentNodeId) ?? 0;
  }

  function clearDocumentBlockHistory(documentNodeId: string): void {
    documentGenerations.set(documentNodeId, getDocumentGeneration(documentNodeId) + 1);
    delete versionsByDocument.value[documentNodeId];
    delete uiStateByDocument.value[documentNodeId];
  }

  function isInHistoryMode(documentNodeId: string, blockId: string): boolean {
    const state = uiStateByDocument.value[documentNodeId]?.[blockId];
    return state?.mode !== 'none' && state?.mode !== undefined;
  }
  return {
    versionsByDocument,
    uiStateByDocument,
    hasAnyHistoryMode,
    setVersions,
    prependVersion,
    setUiState,
    setLoading,
    hasVersions,
    getVersions,
    getUiState,
    setViewMode,
    selectVersion,
    exitHistoryMode,
    clearBlockHistory,
    clearDocumentBlockHistory,
    getDocumentGeneration,
    isInHistoryMode,
  };
}
// 与原先一致：编辑器视图、菜单和历史面板共享 Renderer 进程内的一个状态实例。
let singleton: ReturnType<typeof createBlockHistoryState> | null = null;
export function useBlockHistoryState() {
  return (singleton ??= createBlockHistoryState());
}

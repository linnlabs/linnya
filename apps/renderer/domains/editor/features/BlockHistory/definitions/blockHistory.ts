import type { Ref, ComputedRef } from 'vue';
import type { BlockVersion, CreateBlockVersionParams } from '@/shared/ipc/blockHistoryGateway';

/** 时光机视图模式 */
export type HistoryViewMode = 'none' | 'side-by-side';

/** 单个块的时光机 UI 状态 */
export interface BlockHistoryUiState {
  /** 视图模式 */
  mode: HistoryViewMode;
  /** 并排对比选中的历史版本 */
  selectedVersionId?: string;
  /** 是否正在从后端加载 */
  isLoading: boolean;
}

/** Store 返回类型 */
export interface BlockHistoryStore {
  // 状态：先按文档 ID 分份，再按段落 ID 保存，避免不同文档的同名段落共用一份状态。
  versionsByDocument: Ref<Record<string, Record<string, BlockVersion[]>>>;
  uiStateByDocument: Ref<Record<string, Record<string, BlockHistoryUiState>>>;

  // 计算属性
  hasAnyHistoryMode: ComputedRef<boolean>;

  // 方法
  loadBlockHistory: (documentNodeId: string, blockId: string) => Promise<void>;
  hasVersions: (documentNodeId: string, blockId: string) => boolean;
  getVersions: (documentNodeId: string, blockId: string) => BlockVersion[];
  getUiState: (documentNodeId: string, blockId: string) => BlockHistoryUiState;
  setViewMode: (documentNodeId: string, blockId: string, mode: HistoryViewMode) => void;
  selectVersion: (documentNodeId: string, blockId: string, versionId: string) => void;
  restoreVersion: (
    documentNodeId: string,
    blockId: string,
    versionId: string
  ) => Promise<BlockVersion | null>;
  createVersion: (params: CreateBlockVersionParams) => Promise<BlockVersion | null>;
  exitHistoryMode: (documentNodeId: string, blockId: string) => void;
  clearBlockHistory: (documentNodeId: string, blockId: string) => void;
  clearDocumentBlockHistory: (documentNodeId: string) => void;
  isInHistoryMode: (documentNodeId: string, blockId: string) => boolean;
  deleteVersion: (versionId: string) => Promise<void>;
}

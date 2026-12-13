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
  // 状态
  versionsByBlock: Ref<Record<string, BlockVersion[]>>;
  uiStateByBlock: Ref<Record<string, BlockHistoryUiState>>;

  // 计算属性
  hasAnyHistoryMode: ComputedRef<boolean>;

  // 方法
  loadBlockHistory: (documentNodeId: string, blockId: string) => Promise<void>;
  getVersions: (blockId: string) => BlockVersion[];
  getUiState: (blockId: string) => BlockHistoryUiState;
  setViewMode: (blockId: string, mode: HistoryViewMode) => void;
  selectVersion: (blockId: string, versionId: string) => void;
  restoreVersion: (
    documentNodeId: string,
    blockId: string,
    versionId: string
  ) => Promise<BlockVersion | null>;
  createVersion: (params: CreateBlockVersionParams) => Promise<BlockVersion | null>;
  exitHistoryMode: (blockId: string) => void;
  clearBlockHistory: (blockId: string) => void;
  isInHistoryMode: (blockId: string) => boolean;
  deleteVersion: (versionId: string) => Promise<void>;
}

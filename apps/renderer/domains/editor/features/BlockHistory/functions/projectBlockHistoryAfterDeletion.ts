import type { BlockVersion } from '@/shared/ipc/blockHistoryGateway';
import type { BlockHistoryUiState } from '../definitions/blockHistory';

/**
 * 删除选中项时优先选下一项，没有下一项则选上一项。
 * 删掉的是最后一个版本时，这个块已经没有历史可看：退出历史视图回到普通块，
 * 不能停在“当前版本（尚未记录）/ 未选择版本”这种既没有时间线也没有退出按钮的空对比视图里。
 */
export function projectBlockHistoryAfterDeletion(
  currentVersions: BlockVersion[],
  uiState: BlockHistoryUiState,
  targetIndex: number,
  versionId: string
) {
  const newVersions = [...currentVersions];
  newVersions.splice(targetIndex, 1);

  if (newVersions.length === 0) {
    return {
      versions: newVersions,
      uiState: {
        ...uiState,
        mode: 'none' as const,
        selectedVersionId: undefined,
        selectedVersionIds: undefined,
        focusedLineIndex: undefined,
      },
    };
  }

  // 处理“自动跳到最近的版本”的逻辑

  const isDeletedSelected = uiState.selectedVersionId === versionId;

  let nextSelectedId: string | undefined = uiState.selectedVersionId;

  if (isDeletedSelected) {
    const neighbor = newVersions[targetIndex] ?? newVersions[targetIndex - 1] ?? null;

    nextSelectedId = neighbor ? neighbor.id : undefined;
  }

  return {
    versions: newVersions,
    uiState: {
      ...uiState,
      selectedVersionId: nextSelectedId,
    },
  };
}

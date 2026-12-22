import { createBlockHistoryGateway, type BlockVersion, type CreateBlockVersionParams } from '@/shared/ipc/blockHistoryGateway';
import type { useBlockHistoryState } from '../store/useBlockHistoryStore';
import { projectBlockHistoryAfterDeletion } from '../functions/projectBlockHistoryAfterDeletion';

export function createBlockHistoryActions(state: ReturnType<typeof useBlockHistoryState>) {
  const blockHistoryGateway = createBlockHistoryGateway();
  const { versionsByDocument } = state;
  const inFlightLoads = new Map<string, { generation: number; promise: Promise<void> }>();
  async function loadBlockHistory(documentNodeId: string, blockId: string): Promise<void> {
    const requestKey = `${documentNodeId}::${blockId}`;
    const generation = state.getDocumentGeneration(documentNodeId);
    const existingLoad = inFlightLoads.get(requestKey);
    if (existingLoad && existingLoad.generation === generation) {
      return existingLoad.promise;
    }

    const loadPromise = (async () => {
      state.setLoading(documentNodeId, blockId, true);

      try {
        const result = await blockHistoryGateway.listVersions({
          documentNodeId,
          targetBlockId: blockId,
        });

        // 空数组会禁用历史入口，只有成功读取后才能把列表标为已知。
        if (!result.success) throw new Error(result.error);
        // 文档已关闭清理时丢弃晚到的响应，不把该文档的状态重新写回来。
        if (state.getDocumentGeneration(documentNodeId) !== generation) return;
        state.setVersions(documentNodeId, blockId, result.data);
      } finally {
        if (state.getDocumentGeneration(documentNodeId) === generation) {
          state.setLoading(documentNodeId, blockId, false);
        }
        if (inFlightLoads.get(requestKey)?.generation === generation) {
          inFlightLoads.delete(requestKey);
        }
      }
    })();

    inFlightLoads.set(requestKey, { generation, promise: loadPromise });
    return loadPromise;
  }

  async function restoreVersion(
    documentNodeId: string,
    blockId: string,
    versionId: string
  ): Promise<BlockVersion | null> {
    console.log('[BlockHistoryStore] Requesting restoreVersion:', { blockId, versionId });
    try {
      const result = await blockHistoryGateway.restoreVersion({
        documentNodeId,
        targetBlockId: blockId,
        sourceVersionId: versionId,
      });

      if (result.success) {
        console.log(
          '[BlockHistoryStore] Restore successful, new version created:',
          result.data.version_number
        );
        // 恢复已在后端提交，列表刷新失败不能让调用方误以为需要再次恢复。
        await loadBlockHistory(documentNodeId, blockId).catch(error => {
          console.error('[BlockHistoryStore] 恢复后刷新历史版本失败:', error);
        });
        return result.data;
      } else {
        console.error('[BlockHistoryStore] 恢复版本失败:', result.error);
        return null;
      }
    } catch (error) {
      console.error('[BlockHistoryStore] 恢复版本异常:', error);
      return null;
    }
  }

  async function createVersion(params: CreateBlockVersionParams): Promise<BlockVersion | null> {
    try {
      const result = await blockHistoryGateway.createVersion(params);

      if (result.success) {
        // 更新本地缓存时写回创建请求所属的文档和段落，不依赖当前活动文档。
        state.prependVersion(params.documentNodeId, params.targetBlockId, result.data);
        return result.data;
      } else {
        console.error('[BlockHistoryStore] 创建版本失败:', result.error);
        return null;
      }
    } catch (error) {
      console.error('[BlockHistoryStore] 创建版本异常:', error);
      return null;
    }
  }

  async function deleteVersion(versionId: string): Promise<void> {
    // 找到该版本所属的文档、块以及在列表中的下标
    let targetDocumentNodeId: string | null = null;
    let targetBlockId: string | null = null;
    let targetIndex = -1;

    for (const [documentNodeId, versionsByBlock] of Object.entries(versionsByDocument.value)) {
      for (const [blockId, versions] of Object.entries(versionsByBlock)) {
        const index = versions.findIndex(version => version.id === versionId);
        if (index !== -1) {
          targetDocumentNodeId = documentNodeId;
          targetBlockId = blockId;
          targetIndex = index;
          break;
        }
      }
      if (targetBlockId !== null) break;
    }

    if (targetDocumentNodeId === null || targetBlockId === null || targetIndex === -1) {
      console.warn('[BlockHistoryStore] deleteVersion: 未在本地缓存中找到目标版本', versionId);
      // 依然尝试通知后端删除，以防只是本地状态缺失
      await blockHistoryGateway.deleteVersion({ versionId });
      return;
    }

    try {
      const result = await blockHistoryGateway.deleteVersion({ versionId });
      if (!result.success) {
        console.error('[BlockHistoryStore] 删除版本失败:', result.error);
        return;
      }
    } catch (error) {
      console.error('[BlockHistoryStore] 删除版本异常:', error);
      return;
    }

    const currentVersions = versionsByDocument.value[targetDocumentNodeId]?.[targetBlockId] ?? [];
    if (!currentVersions.length) {
      return;
    }

    const plan = projectBlockHistoryAfterDeletion(
      currentVersions,
      state.getUiState(targetDocumentNodeId, targetBlockId),
      targetIndex,
      versionId
    );
    state.setVersions(targetDocumentNodeId, targetBlockId, plan.versions);
    state.setUiState(targetDocumentNodeId, targetBlockId, plan.uiState);
  }
  return { loadBlockHistory, restoreVersion, createVersion, deleteVersion };
}

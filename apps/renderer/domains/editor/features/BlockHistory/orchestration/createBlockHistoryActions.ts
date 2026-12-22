import { createBlockHistoryGateway, type BlockVersion, type CreateBlockVersionParams } from '@/shared/ipc/blockHistoryGateway';
import type { useBlockHistoryState } from '../store/useBlockHistoryStore';
import { projectBlockHistoryAfterDeletion } from '../functions/projectBlockHistoryAfterDeletion';

// 历史按钮可能成批进入视口，列表读取只占用少量共享 RPC 名额，保存等操作不经过此队列。
const MAX_CONCURRENT_HISTORY_READS = 8;

export function createBlockHistoryActions(state: ReturnType<typeof useBlockHistoryState>) {
  const blockHistoryGateway = createBlockHistoryGateway();
  const { versionsByBlock } = state;
  const inFlightLoads = new Map<string, Promise<void>>();
  const waiting: Array<() => void> = [];
  let activeReads = 0;

  async function loadBlockHistory(documentNodeId: string, blockId: string): Promise<void> {
    const requestKey = `${documentNodeId}::${blockId}`;
    const existingLoad = inFlightLoads.get(requestKey);
    if (existingLoad) {
      return existingLoad;
    }

    const loadPromise = (async () => {
      // 等待中的同一块也共享这次加载，避免菜单和视口分别占用名额。
      if (activeReads < MAX_CONCURRENT_HISTORY_READS) activeReads++;
      else await new Promise<void>(resume => waiting.push(resume));
      state.setLoading(blockId, true);

      try {
        const result = await blockHistoryGateway.listVersions({
          documentNodeId,
          targetBlockId: blockId,
        });

        // 空数组会禁用历史入口，只有成功读取后才能把列表标为已知。
        if (!result.success) throw new Error(result.error);
        state.setVersions(blockId, result.data);
      } finally {
        state.setLoading(blockId, false);
        inFlightLoads.delete(requestKey);
        // 直接把名额交给最早的等待者，避免新请求在它恢复前抢占空位。
        const next = waiting.shift();
        if (next) next();
        else activeReads--;
      }
    })();

    inFlightLoads.set(requestKey, loadPromise);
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
        // 更新本地缓存
        const blockId = params.targetBlockId;
        state.prependVersion(blockId, result.data);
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
    // 找到该版本所属的块以及在列表中的下标
    let targetBlockId: string | null = null;
    let targetIndex = -1;

    for (const [blockId, versions] of Object.entries(versionsByBlock.value)) {
      const index = versions.findIndex(version => version.id === versionId);
      if (index !== -1) {
        targetBlockId = blockId;
        targetIndex = index;
        break;
      }
    }

    if (!targetBlockId || targetIndex === -1) {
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

    const currentVersions = versionsByBlock.value[targetBlockId] ?? [];
    if (!currentVersions.length) {
      return;
    }

    const plan = projectBlockHistoryAfterDeletion(
      currentVersions,
      state.getUiState(targetBlockId),
      targetIndex,
      versionId
    );
    state.setVersions(targetBlockId, plan.versions);
    state.setUiState(targetBlockId, plan.uiState);
  }
  return { loadBlockHistory, restoreVersion, createVersion, deleteVersion };
}

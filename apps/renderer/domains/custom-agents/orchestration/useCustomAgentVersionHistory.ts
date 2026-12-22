import { getCurrentScope, onScopeDispose, ref, shallowRef, watch } from 'vue';
import type { CustomAgent, CustomAgentVersion } from '@app/schemas/custom-agents';
import type {
  CustomAgentGetRequest,
  CustomAgentGetResult,
  CustomAgentMutationResult,
  CustomAgentRestoreVersionRequest,
  CustomAgentVersionRequest,
  CustomAgentVersionResult,
  CustomAgentVersionsRequest,
  CustomAgentVersionsResult,
} from '@app/schemas/custom-agent-requests';
import { customAgentsClient } from '../adapters/customAgentsClient';
import type { CustomAgentMessageResolver } from '../definitions/customAgentMessages';
import { resolveCustomAgentFailureMessage } from '../functions/customAgentErrors';

export interface CustomAgentVersionSummaryItem {
  readonly version: number;
  readonly created_at: number;
  readonly changed_by: CustomAgentVersion['changedBy'];
  readonly restored: boolean;
}

export interface CustomAgentVersionHistoryClientPort {
  readonly get: (request: CustomAgentGetRequest) => Promise<CustomAgentGetResult>;
  readonly versions: (request: CustomAgentVersionsRequest) => Promise<CustomAgentVersionsResult>;
  readonly version: (request: CustomAgentVersionRequest) => Promise<CustomAgentVersionResult>;
  readonly restoreVersion: (request: CustomAgentRestoreVersionRequest) => Promise<CustomAgentMutationResult>;
}

export interface CustomAgentVersionHistoryDeps {
  readonly client?: CustomAgentVersionHistoryClientPort;
  readonly message: CustomAgentMessageResolver;
  readonly formatTime: (timestampMs: number) => string;
  readonly notify: (text: string, type: 'success' | 'info' | 'error') => void;
  readonly onRestored: (agent: CustomAgent) => Promise<void> | void;
  readonly onDeletedElsewhere: () => void;
  readonly refreshList: () => Promise<void> | void;
  readonly getChangeSeq?: () => number;
}

/**
 * 管理同页只读“历史版本”查看与一键恢复流程；可不挂载组件直接单测。
 * 恢复不弹确认（后端会产生新版本，随时可换回）；遇到 version_conflict 时刷新版本列表并提示查看最新。
 */
export function useCustomAgentVersionHistory(deps: CustomAgentVersionHistoryDeps) {
  const client = deps.client ?? customAgentsClient;

  const active = ref(false);
  const agentId = ref<string | null>(null);
  const currentVersion = ref<number | null>(null);
  const versions = shallowRef<readonly CustomAgentVersionSummaryItem[]>([]);
  const selectedVersionNumber = ref<number | null>(null);
  const selectedVersion = shallowRef<CustomAgentVersion | null>(null);
  const listLoading = ref(false);
  const detailLoading = ref(false);
  const loadError = ref('');
  const restoring = ref(false);

  const detailCache = new Map<number, CustomAgentVersion>();
  let listSeq = 0;
  let detailSeq = 0;
  let syncSeq = 0;

  function reset(): void {
    listSeq += 1;
    detailSeq += 1;
    syncSeq += 1;
    active.value = false;
    agentId.value = null;
    currentVersion.value = null;
    versions.value = [];
    selectedVersionNumber.value = null;
    selectedVersion.value = null;
    listLoading.value = false;
    detailLoading.value = false;
    loadError.value = '';
    restoring.value = false;
    detailCache.clear();
  }

  async function loadVersionDetail(targetAgentId: string, versionNumber: number): Promise<void> {
    selectedVersionNumber.value = versionNumber;
    // 命中缓存也要递增序号，让前一个尚未返回的读取请求作废，避免回包把正在看的版本盖掉。
    const seq = ++detailSeq;
    const cached = detailCache.get(versionNumber);
    if (cached) {
      selectedVersion.value = cached;
      detailLoading.value = false;
      return;
    }

    detailLoading.value = true;
    try {
      const result = await client.version({ id: targetAgentId, version: versionNumber });
      if (seq !== detailSeq || !active.value || agentId.value !== targetAgentId) return;
      if (result.status === 'ok') {
        detailCache.set(versionNumber, result.version);
        selectedVersion.value = result.version;
        return;
      }
      deps.notify(deps.message('customAgents.error.deleted'), 'info');
      reset();
      deps.onDeletedElsewhere();
    } catch (error: unknown) {
      if (seq !== detailSeq) return;
      console.warn('[custom-agents] 读取历史版本详情失败', error);
      loadError.value = deps.message('customAgents.history.loadFailed');
    } finally {
      if (seq === detailSeq) detailLoading.value = false;
    }
  }

  async function loadVersionsList(targetAgentId: string, expectedCurrentVersion: number): Promise<void> {
    const seq = ++listSeq;
    listLoading.value = true;
    loadError.value = '';
    detailCache.clear();
    try {
      const result = await client.versions({ id: targetAgentId });
      if (seq !== listSeq || !active.value || agentId.value !== targetAgentId) return;
      if (result.status !== 'ok') {
        deps.notify(deps.message('customAgents.error.deleted'), 'info');
        reset();
        deps.onDeletedElsewhere();
        return;
      }
      const sorted = [...result.versions].sort((a, b) => b.version - a.version);
      versions.value = sorted;
      const latestVersion = sorted[0]?.version ?? expectedCurrentVersion;
      currentVersion.value = latestVersion;
      if (sorted[0]) {
        await loadVersionDetail(targetAgentId, sorted[0].version);
      } else {
        selectedVersionNumber.value = null;
        selectedVersion.value = null;
      }
    } catch (error: unknown) {
      if (seq !== listSeq) return;
      console.warn('[custom-agents] 读取历史版本列表失败', error);
      loadError.value = deps.message('customAgents.history.loadFailed');
    } finally {
      if (seq === listSeq) listLoading.value = false;
    }
  }

  async function open(targetAgentId: string, targetCurrentVersion: number): Promise<void> {
    reset();
    active.value = true;
    agentId.value = targetAgentId;
    currentVersion.value = targetCurrentVersion;
    await loadVersionsList(targetAgentId, targetCurrentVersion);
  }

  function retry(): void {
    if (!agentId.value || currentVersion.value === null) return;
    void loadVersionsList(agentId.value, currentVersion.value);
  }

  async function selectVersion(versionNumber: number): Promise<void> {
    if (!active.value || !agentId.value) return;
    if (selectedVersionNumber.value === versionNumber && selectedVersion.value && !detailLoading.value) return;
    await loadVersionDetail(agentId.value, versionNumber);
  }

  async function restoreSelected(): Promise<void> {
    if (!active.value || !agentId.value || currentVersion.value === null) return;
    if (detailLoading.value || restoring.value) return;
    const displayed = selectedVersion.value;
    if (!displayed || displayed.version !== selectedVersionNumber.value) return;
    if (displayed.version === currentVersion.value) return;

    const targetId = agentId.value;
    const targetVersion = displayed.version;
    const targetCreatedAt = displayed.createdAt;
    restoring.value = true;
    try {
      const result = await client.restoreVersion({
        id: targetId,
        version: targetVersion,
        expected_version: currentVersion.value,
      });
      if (result.status === 'ok') {
        const timeLabel = deps.formatTime(targetCreatedAt);
        reset();
        await deps.onRestored(result.agent);
        void deps.refreshList();
        deps.notify(deps.message('customAgents.history.restoredNotice', { time: timeLabel }), 'success');
        return;
      }
      if (result.code === 'version_conflict') {
        deps.notify(deps.message('customAgents.history.versionConflict'), 'info');
        await loadVersionsList(targetId, result.currentVersion);
        return;
      }
      if (result.code === 'deleted' || result.code === 'purged' || result.code === 'not_found') {
        deps.notify(deps.message('customAgents.error.deleted'), 'info');
        reset();
        deps.onDeletedElsewhere();
        void deps.refreshList();
        return;
      }
      deps.notify(resolveCustomAgentFailureMessage(result, deps.message), 'error');
    } catch (error: unknown) {
      console.warn('[custom-agents] 恢复历史版本失败', error);
      deps.notify(deps.message('customAgents.error.actionFailed'), 'error');
    } finally {
      restoring.value = false;
    }
  }

  async function syncFromRemoteChange(): Promise<void> {
    if (!active.value || !agentId.value || restoring.value || listLoading.value) return;
    const targetId = agentId.value;
    const seq = ++syncSeq;
    try {
      const result = await client.get({ id: targetId });
      if (seq !== syncSeq || !active.value || agentId.value !== targetId) return;
      if (result.status !== 'ok') {
        const deletedName = selectedVersion.value?.definition.name
          ?? (result.status === 'deleted' ? result.agent.definition.name : undefined);
        deps.notify(
          deletedName
            ? deps.message('customAgents.editor.deletedElsewhere', { name: deletedName })
            : deps.message('customAgents.editor.deletedElsewhereUnnamed'),
          'info',
        );
        reset();
        deps.onDeletedElsewhere();
      }
    } catch (error: unknown) {
      console.warn('[custom-agents] 校验历史版本所属 Agent 状态失败', error);
    }
  }

  const stopChangeWatch = deps.getChangeSeq
    ? watch(deps.getChangeSeq, () => {
        void syncFromRemoteChange();
      })
    : null;

  function close(): void {
    reset();
  }

  function dispose(): void {
    stopChangeWatch?.();
    reset();
  }

  if (getCurrentScope()) {
    onScopeDispose(dispose);
  }

  return {
    active,
    agentId,
    currentVersion,
    versions,
    selectedVersionNumber,
    selectedVersion,
    listLoading,
    detailLoading,
    loadError,
    restoring,
    open,
    retry,
    selectVersion,
    restoreSelected,
    close,
    dispose,
  };
}

import { isObjectLike } from '@linnya/foundation';
import type { ZodType } from 'zod';
import type {
  PluginId,
  PluginMeta,
  PluginRemoteInstallResult,
  PluginRemoteUpdateCheckResult,
  PluginStoreDetail,
  PluginStateView,
  PluginStoreListItem,
  PluginStoreListData,
} from '@app/schemas';
import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import { listRendererPluginMetas } from './registry';
import {
  createPluginRuntimeError,
  normalizePluginRuntimeUserError,
  type PluginRuntimeUserError,
  type PluginRuntimeErrorCode,
} from './definitions/pluginRuntimeErrors';

import {
  PluginStatesSchema,
  PluginStoreListSchema,
  PluginStoreDetailSchema,
  PluginRemoteInstallSchema,
  PluginRemoteUpdateCheckSchema,
} from './definitions/pluginIpcResponses';

interface PluginIpcFailure {
  success: false;
  error: PluginRuntimeUserError;
}

interface PluginBackendChangeSubscriptionOptions {
  afterRefresh?: () => void | Promise<void>;
}

interface PluginMutationSuccess {
  success: true;
}

interface PluginMutationFailure {
  success: false;
  error: PluginRuntimeUserError;
}

type PluginMutationResult = PluginMutationSuccess | PluginMutationFailure;

function decodePluginResponse<T>(
  schema: ZodType<T>,
  invalidResponse: PluginRuntimeErrorCode,
  operationFailed: PluginRuntimeErrorCode,
  invalidData: PluginRuntimeErrorCode,
) {
  return (result: unknown): { success: true; data: T } | PluginIpcFailure => {
    if (!isObjectLike(result)) {
      return { success: false, error: createPluginRuntimeError(invalidResponse) };
    }
    if (result.success !== true) {
      return {
        success: false,
        error: result.error === undefined
          ? createPluginRuntimeError(operationFailed)
          : normalizePluginRuntimeUserError(result.error),
      };
    }
    const parsed = schema.safeParse(result.data);
    return parsed.success
      ? { success: true, data: parsed.data }
      : { success: false, error: createPluginRuntimeError(invalidData) };
  };
}

const parsePluginListResult = decodePluginResponse<PluginStateView[]>(
  PluginStatesSchema, 'pluginStateResponseInvalid', 'pluginStateReadFailed', 'pluginStateSchemaInvalid',
);
const parsePluginStoreListResult = decodePluginResponse<PluginStoreListData>(
  PluginStoreListSchema, 'pluginStoreListResponseInvalid', 'pluginStoreListReadFailed', 'pluginStoreListSchemaInvalid',
);
const parsePluginStoreDetailResult = decodePluginResponse<PluginStoreDetail>(
  PluginStoreDetailSchema, 'pluginStoreDetailResponseInvalid', 'pluginStoreDetailReadFailed', 'pluginStoreDetailSchemaInvalid',
);
const parsePluginRemoteInstallResult = decodePluginResponse<PluginRemoteInstallResult>(
  PluginRemoteInstallSchema, 'pluginRemoteInstallResponseInvalid', 'pluginRemoteInstallFailed', 'pluginRemoteInstallSchemaInvalid',
);
const parsePluginRemoteUpdateCheckResult = decodePluginResponse<PluginRemoteUpdateCheckResult>(
  PluginRemoteUpdateCheckSchema, 'pluginRemoteUpdateCheckResponseInvalid', 'pluginRemoteUpdateCheckFailed', 'pluginRemoteUpdateCheckSchemaInvalid',
);

function parsePluginMutationResult(result: unknown): PluginMutationResult {
  if (!isObjectLike(result)) {
    return { success: false, error: createPluginRuntimeError('pluginMutationResponseInvalid') };
  }
  if (result.success === true) {
    return { success: true };
  }
  return {
    success: false,
    error: result.error === undefined
      ? createPluginRuntimeError('pluginMutationFailed')
      : normalizePluginRuntimeUserError(result.error),
  };
}

function throwPluginRuntimeError(error: PluginRuntimeUserError): never {
  throw error;
}

function readPluginStoreError(caught: unknown): PluginRuntimeUserError {
  return normalizePluginRuntimeUserError(caught);
}

function stateViewsFromRegisteredMetas(metas: readonly PluginMeta[]): PluginStateView[] {
  return metas.map(meta => ({ meta, state: 'enabled' as const }));
}

export const useEnabledPluginsStore = defineStore('enabledPlugins', () => {
  const states = ref<PluginStateView[]>([]);
  const isLoading = ref(false);
  const hasLoaded = ref(false);
  const error = ref<PluginRuntimeUserError | null>(null);
  const isStoreItemsLoading = ref(false);
  const hasLoadedStoreItems = ref(false);
  const remoteServiceEnabled = ref(false);
  const storeItemsError = ref<PluginRuntimeUserError | null>(null);
  const storePresentationByPluginId = ref(new Map<PluginId, PluginStoreListItem>());
  const storeDetailsByPluginId = ref<Record<PluginId, PluginStoreDetail>>({});
  const storeDetailError = ref<PluginRuntimeUserError | null>(null);

  const stateByPluginId = computed(
    () => new Map(states.value.map(state => [state.meta.id, state]))
  );
  const enabledPluginIds = computed<ReadonlySet<PluginId>>(
    () =>
      new Set(
        states.value
          .filter(state => state.state === 'enabled' && !state.runtimeUnavailable && !state.awaitingMigration)
          .map(state => state.meta.id)
      )
  );
  const storeItems = computed<PluginStoreListItem[]>(() => states.value.map(state => {
    const presentation = storePresentationByPluginId.value.get(state.meta.id);
    return presentation ? { ...presentation, ...state, data: presentation.data } : state;
  }));

  function seedFromRegisteredRendererPlugins(): void {
    if (hasLoaded.value || states.value.length > 0) return;
    states.value = stateViewsFromRegisteredMetas(listRendererPluginMetas());
  }

  function isPluginEnabled(pluginId: PluginId): boolean {
    return enabledPluginIds.value.has(pluginId);
  }

  function getPluginState(pluginId: PluginId): PluginStateView | null {
    return stateByPluginId.value.get(pluginId) ?? null;
  }

  async function refresh(): Promise<void> {
    const pluginsApi = window.electronAPI?.plugins;
    if (!pluginsApi) {
      states.value = stateViewsFromRegisteredMetas(listRendererPluginMetas());
      hasLoaded.value = true;
      error.value = null;
      return;
    }

    isLoading.value = true;
    try {
      const result = parsePluginListResult(await pluginsApi.list());
      if (!result.success) {
        throwPluginRuntimeError(result.error);
      }
      states.value = result.data;
      hasLoaded.value = true;
      error.value = null;
    } catch (caught) {
      error.value = readPluginStoreError(caught);
      throw caught;
    } finally {
      isLoading.value = false;
    }
  }

  async function refreshStoreItems(): Promise<void> {
    const pluginsApi = window.electronAPI?.plugins;
    if (!pluginsApi?.storeList) {
      if (!hasLoaded.value) {
        states.value = stateViewsFromRegisteredMetas(listRendererPluginMetas());
        hasLoaded.value = true;
        error.value = null;
      }
      hasLoadedStoreItems.value = true;
      storeItemsError.value = null;
      return;
    }

    isStoreItemsLoading.value = true;
    try {
      const result = parsePluginStoreListResult(await pluginsApi.storeList());
      if (!result.success) {
        throwPluginRuntimeError(result.error);
      }
      storePresentationByPluginId.value = new Map(result.data.items.map(item => [item.meta.id, item]));
      if (!hasLoaded.value) {
        states.value = result.data.items.map(
          ({ meta, state, reason, runtimeUnavailable, pendingRestartVersion, awaitingMigration }) => ({
            meta,
            state,
            ...(reason === undefined ? {} : { reason }),
            ...(runtimeUnavailable === undefined ? {} : { runtimeUnavailable }),
            ...(pendingRestartVersion === undefined ? {} : { pendingRestartVersion }),
            ...(awaitingMigration === undefined ? {} : { awaitingMigration }),
          })
        );
        hasLoaded.value = true;
        error.value = null;
      }
      hasLoadedStoreItems.value = true;
      remoteServiceEnabled.value = result.data.remoteServiceEnabled;
      storeItemsError.value = null;
    } catch (caught) {
      storeItemsError.value = readPluginStoreError(caught);
      throw caught;
    } finally {
      isStoreItemsLoading.value = false;
    }
  }

  async function loadStoreDetail(pluginId: PluginId): Promise<PluginStoreDetail> {
    const pluginsApi = window.electronAPI?.plugins;
    if (!pluginsApi?.getDetail) {
      const fallback = storeItems.value.find(item => item.meta.id === pluginId);
      if (!fallback) {
        throw createPluginRuntimeError('pluginStoreDetailUnavailable', { pluginId });
      }
      const detail: PluginStoreDetail = { ...fallback };
      storeDetailsByPluginId.value = {
        ...storeDetailsByPluginId.value,
        [pluginId]: detail,
      };
      storeDetailError.value = null;
      return detail;
    }

    try {
      const result = parsePluginStoreDetailResult(await pluginsApi.getDetail(pluginId));
      if (!result.success) {
        throwPluginRuntimeError(result.error);
      }
      storeDetailsByPluginId.value = {
        ...storeDetailsByPluginId.value,
        [pluginId]: result.data,
      };
      storeDetailError.value = null;
      return result.data;
    } catch (caught) {
      storeDetailError.value = readPluginStoreError(caught);
      throw caught;
    }
  }

  async function runMutation(operation: () => Promise<unknown>): Promise<void> {
    const result = parsePluginMutationResult(await operation());
    if (!result.success) {
      throwPluginRuntimeError(result.error);
    }
    await refresh();
    if (hasLoadedStoreItems.value) {
      await refreshStoreItems();
    }
  }

  async function checkPluginRemoteUpdate(
    pluginId: PluginId
  ): Promise<PluginRemoteUpdateCheckResult> {
    const pluginsApi = window.electronAPI?.plugins;
    if (!pluginsApi?.checkRemoteUpdate) {
      throw createPluginRuntimeError('pluginRemoteUpdateCheckUnsupported');
    }

    const result = parsePluginRemoteUpdateCheckResult(await pluginsApi.checkRemoteUpdate(pluginId));
    if (!result.success) {
      throwPluginRuntimeError(result.error);
    }
    return result.data;
  }

  async function installPluginFromRemote(pluginId: PluginId): Promise<PluginRemoteInstallResult> {
    const pluginsApi = window.electronAPI?.plugins;
    if (!pluginsApi?.installFromRemote) {
      throw createPluginRuntimeError('pluginRemoteInstallUnsupported');
    }

    const result = parsePluginRemoteInstallResult(await pluginsApi.installFromRemote(pluginId));
    if (!result.success) {
      throwPluginRuntimeError(result.error);
    }
    await refresh();
    if (hasLoadedStoreItems.value) {
      await refreshStoreItems();
    }
    return result.data;
  }

  async function installPluginFromBundled(pluginId: PluginId): Promise<PluginRemoteInstallResult> {
    const pluginsApi = window.electronAPI?.plugins;
    if (!pluginsApi?.installBundled) {
      throw createPluginRuntimeError('pluginRemoteInstallUnsupported');
    }

    const result = parsePluginRemoteInstallResult(await pluginsApi.installBundled(pluginId));
    if (!result.success) {
      throwPluginRuntimeError(result.error);
    }
    await refresh();
    if (hasLoadedStoreItems.value) {
      await refreshStoreItems();
    }
    return result.data;
  }

  async function uninstallPlugin(
    pluginId: PluginId,
    options: { readonly deleteData?: boolean } = {},
  ): Promise<{ releasedBytes?: number; cleanupIncomplete?: boolean } | undefined> {
    const pluginsApi = window.electronAPI?.plugins;
    if (!pluginsApi) {
      throw createPluginRuntimeError('pluginUninstallUnsupported');
    }
    const response = options.deleteData ? await pluginsApi.uninstall(pluginId, options) : await pluginsApi.uninstall(pluginId);
    await runMutation(() => Promise.resolve(response));
    return response.data;
  }

  async function setPluginEnabled(pluginId: PluginId, enabled: boolean): Promise<void> {
    const pluginsApi = window.electronAPI?.plugins;
    if (!pluginsApi) {
      throw createPluginRuntimeError('pluginToggleUnsupported');
    }
    await runMutation(() => pluginsApi.setEnabled(pluginId, enabled));
  }

  // 启动只读启用态：它是 renderer 插件同步唯一需要的输入。后端插件诊断不进 store，
  // 由 App 在插件加载之后读一次写进日志。
  async function initialize(): Promise<void> {
    seedFromRegisteredRendererPlugins();
    await refresh();
  }

  function subscribeToBackendChanges(
    options: PluginBackendChangeSubscriptionOptions = {}
  ): () => void {
    const pluginsApi = window.electronAPI?.plugins;
    if (!pluginsApi) return () => {};

    return pluginsApi.onChanged(() => {
      void (async () => {
        try {
          await refresh();
        } catch (caught) {
          // 启用态读不到，renderer 同步和商店展示都没有新状态可依据，本轮到此为止。
          console.warn('[enabledPluginsStore] 插件变更后启用态刷新失败:', caught);
          return;
        }
        // 启用态读到后，renderer 同步与商店条目各刷各的、各记各的失败：商店条目读失败
        // 不能让已启用插件不加载，插件同步失败也不能让商店停在旧状态。
        // renderer 同步排在前面，缩短“插件已启用、入口还没排队同步”的空档。
        try {
          await options.afterRefresh?.();
        } catch (caught) {
          console.warn('[enabledPluginsStore] 插件变更后 renderer 同步失败:', caught);
        }
        if (!hasLoadedStoreItems.value) return;
        try {
          await refreshStoreItems();
        } catch (caught) {
          console.warn('[enabledPluginsStore] 插件变更后商店条目刷新失败:', caught);
        }
      })();
    });
  }

  function subscribeToDataChanges(selectedPluginId: () => PluginId | null): () => void {
    const pluginsApi = window.electronAPI?.plugins;
    if (!pluginsApi?.onDataChanged) return () => {};
    return pluginsApi.onDataChanged(pluginId => {
      void (async () => {
        try {
          await refreshStoreItems();
          if (selectedPluginId() === pluginId) await loadStoreDetail(pluginId);
        } catch (caught) {
          console.warn('[enabledPluginsStore] 插件数据摘要刷新失败:', caught);
        }
      })();
    });
  }

  return {
    remoteServiceEnabled,
    states,
    isLoading,
    hasLoaded,
    error,
    storeItems,
    isStoreItemsLoading,
    hasLoadedStoreItems,
    storeItemsError,
    storeDetailsByPluginId,
    storeDetailError,
    enabledPluginIds,
    seedFromRegisteredRendererPlugins,
    isPluginEnabled,
    getPluginState,
    refresh,
    refreshStoreItems,
    loadStoreDetail,
    initialize,
    checkPluginRemoteUpdate,
    installPluginFromRemote,
    installPluginFromBundled,
    uninstallPlugin,
    setPluginEnabled,
    subscribeToBackendChanges,
    subscribeToDataChanges,
    normalizeUserError: normalizePluginRuntimeUserError,
  };
});

// @vitest-environment jsdom

import type { PluginStateView } from '@app/schemas';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useEnabledPluginsStore } from './enabledPluginsStore';

// 诊断和商店条目只供展示与排查；这里验证它们读失败时，renderer 插件同步仍按启用态进行。

function pluginState(id: string, state: PluginStateView['state']): PluginStateView {
  return {
    meta: { id, name: id, version: '1.0.0', description: id, developer: 'Linnya', builtin: true },
    state,
  };
}

interface PluginsTestApi {
  readonly list: ReturnType<typeof vi.fn<() => Promise<unknown>>>;
  readonly diagnostics: ReturnType<typeof vi.fn<() => Promise<unknown>>>;
  readonly storeList: ReturnType<typeof vi.fn<() => Promise<unknown>>>;
  readonly onChanged: (callback: () => void) => () => void;
  /** 模拟 Host 推送一次插件变更。 */
  readonly emitChanged: () => void;
}

function createPluginsApi(initialStates: PluginStateView[]): PluginsTestApi {
  let states = initialStates;
  const listeners = new Set<() => void>();
  return {
    list: vi.fn<() => Promise<unknown>>(async () => ({ success: true, data: states })),
    // 诊断 IPC 本身抛错：这是本测试要覆盖的故障。
    diagnostics: vi.fn<() => Promise<unknown>>(async () => {
      throw new Error('diagnostics ipc failed');
    }),
    storeList: vi.fn<() => Promise<unknown>>(async () => ({
      success: true,
      data: { items: states, remoteServiceEnabled: false },
    })),
    onChanged(callback) {
      listeners.add(callback);
      return () => listeners.delete(callback);
    },
    emitChanged() {
      states = states.map(state => ({ ...state, state: 'enabled' }));
      for (const listener of listeners) listener();
    },
  };
}

function installPluginsApi(api: PluginsTestApi): void {
  Object.defineProperty(window, 'electronAPI', { configurable: true, value: { plugins: api } });
}

beforeEach(() => {
  setActivePinia(createPinia());
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  Object.defineProperty(window, 'electronAPI', { configurable: true, value: undefined });
  vi.restoreAllMocks();
});

describe('enabledPluginsStore 诊断读取失败', () => {
  it('启动：诊断 IPC 抛错不影响读启用态，错误只记在 diagnosticsError', async () => {
    const api = createPluginsApi([pluginState('slides', 'enabled'), pluginState('mindmap', 'disabled')]);
    installPluginsApi(api);
    const store = useEnabledPluginsStore();

    // App 先 initialize 拿启用态并加载插件，之后才读诊断。
    await store.initialize();
    expect(Array.from(store.enabledPluginIds)).toEqual(['slides']);
    expect(api.diagnostics).not.toHaveBeenCalled();

    await expect(store.refreshDiagnostics()).rejects.toThrow();
    expect(store.diagnosticsError?.code).toBe('pluginOperationUnknown');
    expect(Array.from(store.enabledPluginIds)).toEqual(['slides']);
  });

  it('插件变更：诊断和商店条目都读失败时，renderer 同步仍按新启用态执行', async () => {
    const api = createPluginsApi([pluginState('slides', 'enabled'), pluginState('mindmap', 'disabled')]);
    installPluginsApi(api);
    const store = useEnabledPluginsStore();
    await store.initialize();
    // 用户打开过插件商店，变更后才会刷新商店条目。
    await store.refreshStoreItems();
    api.storeList.mockRejectedValue(new Error('store list ipc failed'));

    const syncedEnabledIds: string[][] = [];
    store.subscribeToBackendChanges({
      afterRefresh: () => {
        syncedEnabledIds.push(Array.from(store.enabledPluginIds));
      },
    });
    api.emitChanged();

    await vi.waitFor(() => expect(store.storeItemsError).not.toBeNull());
    expect(syncedEnabledIds).toEqual([['slides', 'mindmap']]);
    // 商店条目先失败，同一段里的诊断不再读；两者都不影响上面的同步。
    api.storeList.mockResolvedValue({ success: true, data: { items: store.states, remoteServiceEnabled: false } });
    api.emitChanged();
    await vi.waitFor(() => expect(store.diagnosticsError).not.toBeNull());
    expect(store.storeItemsError).toBeNull();
    expect(syncedEnabledIds).toHaveLength(2);
  });

  it('插件变更：renderer 同步失败时，商店条目和诊断照常刷新', async () => {
    const api = createPluginsApi([pluginState('slides', 'disabled')]);
    installPluginsApi(api);
    const store = useEnabledPluginsStore();
    await store.initialize();
    await store.refreshStoreItems();

    store.subscribeToBackendChanges({
      afterRefresh: async () => {
        throw new Error('renderer entries read failed');
      },
    });
    api.emitChanged();

    await vi.waitFor(() => expect(store.diagnosticsError).not.toBeNull());
    expect(api.storeList).toHaveBeenCalledTimes(2);
    expect(store.storeItems.map(item => [item.meta.id, item.state])).toEqual([['slides', 'enabled']]);
  });

  it('插件变更：启用态读失败时不做 renderer 同步', async () => {
    const api = createPluginsApi([pluginState('slides', 'disabled')]);
    installPluginsApi(api);
    const store = useEnabledPluginsStore();
    await store.initialize();
    api.list.mockRejectedValue(new Error('list ipc failed'));

    const afterRefresh = vi.fn();
    store.subscribeToBackendChanges({ afterRefresh });
    api.emitChanged();

    await vi.waitFor(() => expect(store.error).not.toBeNull());
    expect(afterRefresh).not.toHaveBeenCalled();
    expect(api.storeList).not.toHaveBeenCalled();
  });
});

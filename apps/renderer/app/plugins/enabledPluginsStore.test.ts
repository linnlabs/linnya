// @vitest-environment jsdom

import type { PluginStateView } from '@app/schemas';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useEnabledPluginsStore } from './enabledPluginsStore';

// 插件变更后，renderer 同步只依赖启用态；商店条目只供展示。两边各自失败，互不连累。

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
  /** 模拟 Host 推送一次插件变更：全部插件变为启用。 */
  readonly emitChanged: () => void;
}

function createPluginsApi(initialStates: PluginStateView[]): PluginsTestApi {
  let states = initialStates;
  const listeners = new Set<() => void>();
  return {
    list: vi.fn<() => Promise<unknown>>(async () => ({ success: true, data: states })),
    diagnostics: vi.fn<() => Promise<unknown>>(async () => ({ success: true, data: [] })),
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

describe('enabledPluginsStore 插件变更刷新', () => {
  it('商店条目读失败时，renderer 同步仍按新启用态执行，且不读后端诊断', async () => {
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
    expect(api.diagnostics).not.toHaveBeenCalled();
  });

  it('renderer 同步失败时，商店条目照常刷新到新状态', async () => {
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

    await vi.waitFor(() => expect(api.storeList).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(store.isStoreItemsLoading).toBe(false));
    expect(store.storeItemsError).toBeNull();
    expect(store.storeItems.map(item => [item.meta.id, item.state])).toEqual([['slides', 'enabled']]);
    // 后端诊断只在启动日志里读一次，插件变更不再读。
    expect(api.diagnostics).not.toHaveBeenCalled();
  });

  it('启用态读失败时不做 renderer 同步，也不刷新商店条目', async () => {
    const api = createPluginsApi([pluginState('slides', 'disabled')]);
    installPluginsApi(api);
    const store = useEnabledPluginsStore();
    await store.initialize();
    await store.refreshStoreItems();
    api.list.mockRejectedValue(new Error('list ipc failed'));

    const afterRefresh = vi.fn();
    store.subscribeToBackendChanges({ afterRefresh });
    api.emitChanged();

    await vi.waitFor(() => expect(store.error).not.toBeNull());
    expect(afterRefresh).not.toHaveBeenCalled();
    expect(api.storeList).toHaveBeenCalledTimes(1);
  });
});

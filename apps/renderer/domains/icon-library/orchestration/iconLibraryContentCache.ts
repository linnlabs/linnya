import { readonly, ref, type Ref } from 'vue';
import type { IconLibraryReadItem, IconLibraryReadResult } from '@app/schemas/icon-library-requests';
import { createFrameBatch } from '@linnya/renderer-ui';
import { iconLibraryClient } from '../adapters/iconLibraryClient';

/** 合同限制单次 icon-library:read 最多读取 50 个编号。 */
const MAX_BATCH_SIZE = 50;

export type IconLibraryReadBatchFn = (ids: readonly string[]) => Promise<IconLibraryReadResult>;

interface DeferredRead {
  readonly promise: Promise<IconLibraryReadItem | null>;
  readonly resolve: (item: IconLibraryReadItem | null) => void;
}

export interface IconLibraryContentLoader {
  /** 同步读取缓存：undefined 表示尚未读过，null 表示服务端确认不存在。 */
  getCached(iconId: string): IconLibraryReadItem | null | undefined;
  /** 读取图标内容：同一帧内的请求合并为一次批量调用，读到后按编号缓存。 */
  read(iconId: string): Promise<IconLibraryReadItem | null>;
  /** 收到 icon-library:changed 时失效缓存并推进版本号，驱动界面重新读取最新内容。 */
  invalidate(): void;
  /** 仅用于测试重置缓存与队列。 */
  clear(): void;
}

function createDeferredRead(): DeferredRead {
  let resolve!: (item: IconLibraryReadItem | null) => void;
  const promise = new Promise<IconLibraryReadItem | null>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

/**
 * 构造图标内容批量读取与缓存器。
 * 同一帧内的读取合并为单次批量请求；收到 icon-library:changed 失效时清空缓存重新读取，
 * 已从库中移除但仍被 Agent 引用的图标在服务端仍可读到，照常展示。
 */
export function createIconLibraryContentLoader(
  readBatch: IconLibraryReadBatchFn,
): IconLibraryContentLoader {
  const cache = new Map<string, IconLibraryReadItem | null>();
  const pending = new Map<string, DeferredRead>();
  const queuedIds = new Set<string>();
  let generation = 0;

  async function flushIds(ids: readonly string[], flushGeneration: number): Promise<void> {
    try {
      const result = await readBatch(ids);
      if (flushGeneration !== generation) return;
      const returned = new Map(result.items.map(item => [item.id, item] as const));
      const missingSet = new Set(result.missing);
      for (const id of ids) {
        const item = returned.get(id) ?? null;
        if (item !== null || missingSet.has(id)) {
          cache.set(id, item);
        }
        const deferred = pending.get(id);
        pending.delete(id);
        deferred?.resolve(item);
      }
    } catch (error: unknown) {
      if (flushGeneration !== generation) return;
      console.warn('[icon-library] 批量读取图标内容失败', error);
      for (const id of ids) {
        const deferred = pending.get(id);
        pending.delete(id);
        deferred?.resolve(null);
      }
    }
  }

  const frameBatch = createFrameBatch(() => {
    if (queuedIds.size === 0) return;
    const ids = Array.from(queuedIds);
    queuedIds.clear();
    const currentGeneration = generation;
    for (let offset = 0; offset < ids.length; offset += MAX_BATCH_SIZE) {
      void flushIds(ids.slice(offset, offset + MAX_BATCH_SIZE), currentGeneration);
    }
  });

  function clearInternal(): void {
    generation += 1;
    frameBatch.cancel();
    queuedIds.clear();
    for (const deferred of pending.values()) {
      deferred.resolve(null);
    }
    pending.clear();
    cache.clear();
  }

  return {
    getCached(iconId) {
      return cache.get(iconId);
    },

    read(iconId) {
      const trimmed = iconId.trim();
      if (!trimmed) return Promise.resolve(null);
      if (cache.has(trimmed)) {
        return Promise.resolve(cache.get(trimmed) ?? null);
      }
      const existing = pending.get(trimmed);
      if (existing) {
        return existing.promise;
      }
      const deferred = createDeferredRead();
      pending.set(trimmed, deferred);
      queuedIds.add(trimmed);
      frameBatch.request();
      return deferred.promise;
    },

    invalidate() {
      clearInternal();
    },

    clear() {
      clearInternal();
    },
  };
}

const defaultLoader = createIconLibraryContentLoader(ids => iconLibraryClient.read({ ids: [...ids] }));
const contentRevision = ref(0);
let stopChangedSubscription: (() => void) | null = null;

/** 懒订阅 icon-library:changed，确保任何界面只要读取过图标库内容就会随推送同步更新。 */
function ensureContentChangeSubscription(): void {
  if (stopChangedSubscription) return;
  if (typeof window === 'undefined' || !window.electronAPI?.iconLibrary?.onChanged) return;
  stopChangedSubscription = iconLibraryClient.onChanged(() => {
    invalidateIconLibraryContentCache();
  });
}

export const iconLibraryContentRevision: Readonly<Ref<number>> = readonly(contentRevision);

export function invalidateIconLibraryContentCache(): void {
  defaultLoader.invalidate();
  contentRevision.value += 1;
}

export function getCachedIconLibraryContent(iconId: string): IconLibraryReadItem | null | undefined {
  return defaultLoader.getCached(iconId);
}

export function readIconLibraryContent(iconId: string): Promise<IconLibraryReadItem | null> {
  ensureContentChangeSubscription();
  return defaultLoader.read(iconId);
}

export function resetIconLibraryContentCacheForTest(): void {
  stopChangedSubscription?.();
  stopChangedSubscription = null;
  defaultLoader.clear();
  contentRevision.value = 0;
}

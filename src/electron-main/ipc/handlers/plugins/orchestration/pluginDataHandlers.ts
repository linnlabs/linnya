import path from 'node:path';
import fs from 'node:fs';
import { isRecord } from '@linnya/foundation';
import type Database from 'better-sqlite3';
import { getRegisteredBackendPluginDirectory } from '../../../../../app-hosts/linnya/plugin-registry/builtin';
import type { BackendRendererIpcStyleRegistrarPort } from '../../../../../app-hosts/linnya/adapters/backend-renderer-requests';
import type { DesktopFileRevealPort } from '../../../../../app-hosts/linnya/desktop-capabilities';
import { PluginStateService } from '../../../../../features/plugins/infrastructure/sqlite/plugin-state.service';
import { pluginDiagnostics } from '../../../../../app-hosts/linnya/plugin-registry/diagnostics';
import { uninstallPluginAndDeleteData } from '../../../../../features/plugins/install/orchestration/uninstallPluginLifecycle';
import { runPluginLifecycleOperationSerially } from '../../../../../features/plugins/install/orchestration/pluginLifecycleSerialExecutor';
import { parsePluginManifest, type PluginDataSummary } from '@app/schemas';
import { resolvePluginCleanupDescriptor } from '../../../../../app-hosts/linnya/plugin-registry/pluginDataRoot';
import { readPluginDataSummaryAsync, cleanupPluginData } from '../../../../../features/plugins/infrastructure/cleanup/pluginDataCleanup';
import { readJsonFile } from '../../../../plugins/loader/pluginLayout';
import { PluginOperationError } from '../../../../../features/plugins/install/definitions/pluginOperationError';

import { classifyPluginOperationError, parsePluginId, pluginRequestLogger as logger } from '../functions/pluginRequestErrors';
import { listKnownPluginMetas, resolveBundledPluginRoot } from './pluginStoreHandlers';

const PLUGIN_DATA_SUMMARY_CACHE_TTL_MS = 2000;
const pluginDataSummaryCache = new Map<string, {
  readonly expiresAt: number;
  readonly data: PluginDataSummary;
}>();
const pluginDataSummaryPending = new Map<string, AbortController>();
const pausedPluginDataMeasurements = new Set<string>();
const emptyPluginData = { bytes: 0, directories: { source: 0, derived: 0, runtime: 0 }, tables: {} };

function abortPluginDataMeasurement(pluginId: string): void {
  pluginDataSummaryPending.get(pluginId)?.abort();
  pluginDataSummaryPending.delete(pluginId);
}

export function invalidatePluginDataSummary(pluginId: string): void {
  abortPluginDataMeasurement(pluginId);
  pausedPluginDataMeasurements.delete(pluginId);
  pluginDataSummaryCache.delete(pluginId);
}

export function declaresCleanableData(manifest: ReturnType<typeof parsePluginManifest>): boolean {
  return Object.values(manifest.dataStorage.directories).some(paths => paths.length > 0);
}

function manifestForPlugin(pluginId: string, bundledRoot: string | null): ReturnType<typeof parsePluginManifest> | null {
  const registered = getRegisteredBackendPluginDirectory(pluginId);
  const declarationRoot = process.env.LINNYA_RESOLVED_PLUGIN_DECLARATION_ROOT;
  // 远程分发插件未安装时没有已登记目录与随包副本，数据声明来自安装包内的 plugin.json。
  const candidates = [
    ...(registered ? [registered] : []),
    ...(bundledRoot ? [path.join(bundledRoot, pluginId)] : []),
    ...(declarationRoot ? [path.join(declarationRoot, pluginId)] : []),
  ];
  for (const directory of candidates) {
    try {
      const manifestPath = path.join(directory, 'plugin.json');
      if (fs.existsSync(manifestPath)) return parsePluginManifest(readJsonFile(manifestPath));
    } catch (error) {
      logger.warn(`[plugins:data] 读取 ${pluginId} manifest 失败`, error);
    }
  }
  return null;
}

function enrichPluginStates(
  states: ReturnType<PluginStateService['listStates']>,
  bundledRoot: string | null,
  scheduleSummary: (state: ReturnType<PluginStateService['listStates']>[number]) => void,
): ReturnType<PluginStateService['listStates']> {
  const enriched: ReturnType<PluginStateService['listStates']> = [];
  for (const state of states) {
    const manifest = manifestForPlugin(state.meta.id, bundledRoot);
    if (!manifest) {
      enriched.push(state);
      continue;
    }
    if (!declaresCleanableData(manifest)) {
      enriched.push(state);
      continue;
    }
    const cached = pluginDataSummaryCache.get(state.meta.id);
    if (pausedPluginDataMeasurements.has(state.meta.id)) {
      enriched.push({ ...state, data: cached?.data, dataMeasurement: 'paused' });
      continue;
    }
    if (cached && cached.expiresAt > Date.now()) {
      enriched.push({ ...state, data: cached.data });
      continue;
    }
    scheduleSummary(state);
    enriched.push({ ...state, data: cached?.data, dataMeasurement: 'running' });
  }
  return enriched;
}

function schedulePluginDataSummary(
  state: ReturnType<PluginStateService['listStates']>[number],
  db: Database.Database,
  onUpdated: (pluginId: string) => void,
): void {
  if (pluginDataSummaryPending.has(state.meta.id)) return;
  const controller = new AbortController();
  pluginDataSummaryPending.set(state.meta.id, controller);
  void (async () => {
    try {
      await new Promise<void>(resolve => setImmediate(resolve));
      if (controller.signal.aborted) return;
      const descriptor = resolvePluginCleanupDescriptor(state.meta.id);
      if (!descriptor) {
        pluginDataSummaryCache.set(state.meta.id, {
          expiresAt: Date.now() + PLUGIN_DATA_SUMMARY_CACHE_TTL_MS,
          data: { ...emptyPluginData, status: 'unavailable', canDelete: false },
        });
        return;
      }
      const data = await readPluginDataSummaryAsync({
        db,
        pluginId: state.meta.id,
        dataRoot: descriptor.dataRoot,
        dataStorage: descriptor.manifest.dataStorage,
        ownedTables: descriptor.manifest.ownedTables,
        pluginInstalled: state.state !== 'missing',
        userRemoved: new PluginStateService(db).getInstalledRecord(state.meta.id)?.userRemoved === true,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      pluginDataSummaryCache.set(state.meta.id, { expiresAt: Date.now() + PLUGIN_DATA_SUMMARY_CACHE_TTL_MS, data });
    } catch (error) {
      if (controller.signal.aborted) return;
      pluginDataSummaryCache.set(state.meta.id, {
        expiresAt: Date.now() + PLUGIN_DATA_SUMMARY_CACHE_TTL_MS,
        data: {
          status: 'unavailable',
          ...emptyPluginData,
          errorCode: 'unknown',
          canDelete: false,
        },
      });
      pluginDiagnostics.record({
        level: 'warn',
        pluginId: state.meta.id,
        capability: null,
        message: `读取插件数据占用失败，已降级显示插件状态: ${error instanceof Error ? error.message : String(error)}`,
      });
    } finally {
      if (!controller.signal.aborted) {
        pluginDataSummaryPending.delete(state.meta.id);
        onUpdated(state.meta.id);
      }
    }
  })();
}

export function registerPluginDataHandlers(options: {
  ipc: BackendRendererIpcStyleRegistrarPort;
  getDb: () => Database.Database;
  fileReveal: Pick<DesktopFileRevealPort, 'revealInFileManager'>;
  publishPluginDataChanged: (pluginId: string) => void;
}) {
  const { ipc, getDb, fileReveal, publishPluginDataChanged } = options;
  const cleanupAbortControllers = new Map<string, AbortController>();

  ipc.handle('plugins:set-data-measurement-paused', async (_event, raw: unknown) => {
    try {
      if (!isRecord(raw) || typeof raw.paused !== 'boolean') throw new Error('插件数据统计未指定暂停状态');
      const pluginId = parsePluginId(raw.pluginId, 'plugins:set-data-measurement-paused');
      const { paused } = raw;
      // 用户点击与扫描完成可能交错；完成的扫描不需要被取消或丢弃。
      if (paused && pluginDataSummaryPending.has(pluginId)) {
        pausedPluginDataMeasurements.add(pluginId);
        abortPluginDataMeasurement(pluginId);
      } else if (!paused) {
        pausedPluginDataMeasurements.delete(pluginId);
      }
      publishPluginDataChanged(pluginId);
      return { success: true };
    } catch (error) {
      logger.error('[plugins:set-data-measurement-paused] failed:', error);
      return { success: false, error: classifyPluginOperationError(error) };
    }
  });
  function beginCleanup(pluginId: string): void {
    const prior = pluginDataSummaryCache.get(pluginId)?.data;
    invalidatePluginDataSummary(pluginId);
    pluginDataSummaryCache.set(pluginId, {
      expiresAt: Infinity,
      data: { ...emptyPluginData, bytes: prior?.bytes ?? 0, directories: prior?.directories ?? emptyPluginData.directories,
        tables: prior?.tables ?? {}, status: 'cleaning', removedEntries: 0, canDelete: false },
    });
    publishPluginDataChanged(pluginId);
  }

  function createCleanupProgressReporter(pluginId: string): (removedEntries: number) => void {
    let nextUpdate = 0;
    return removedEntries => {
      const now = Date.now();
      if (now < nextUpdate) return;
      const current = pluginDataSummaryCache.get(pluginId);
      if (current?.data.status !== 'cleaning') return;
      // 只刷新本机数据面板，不因目录中每个条目都跨进程同步。
      nextUpdate = now + 250;
      pluginDataSummaryCache.set(pluginId, { ...current, data: { ...current.data, removedEntries } });
      publishPluginDataChanged(pluginId);
    };
  }

  function endCleanup(pluginId: string): void {
    cleanupAbortControllers.delete(pluginId);
    invalidatePluginDataSummary(pluginId);
    publishPluginDataChanged(pluginId);
  }

  ipc.handle('plugins:cleanup-data', async (_event, rawPluginId: unknown) => {
    const pluginId = parsePluginId(rawPluginId, 'plugins:cleanup-data');
    try {
      return await runPluginLifecycleOperationSerially({
        pluginId,
        operation: 'cleanup-data',
        async run() {
          const descriptor = resolvePluginCleanupDescriptor(pluginId);
          if (!descriptor || !declaresCleanableData(descriptor.manifest)) {
            throw new PluginOperationError('source-unavailable', `找不到插件 ${pluginId} 的可信清理声明`, { pluginId });
          }
          const service = new PluginStateService(getDb());
          const knownPlugin = listKnownPluginMetas().find(meta => meta.id === pluginId);
          if (!knownPlugin || knownPlugin.required || service.getInstalledRecord(pluginId)?.installed) {
            throw new PluginOperationError('unknown', '仅能清理已卸载或未安装插件的数据', { pluginId });
          }
          service.ensureKnownPluginRegistered(knownPlugin);
          const controller = new AbortController();
          cleanupAbortControllers.set(pluginId, controller);
          try {
            const result = await cleanupPluginData({
              db: getDb(),
              pluginId,
              dataRoot: descriptor.dataRoot,
              dataStorage: descriptor.manifest.dataStorage,
              ownedTables: descriptor.manifest.ownedTables,
              citationSourceNamespace: descriptor.citationSourceNamespace,
              signal: controller.signal,
              onStarted: () => beginCleanup(pluginId),
              onProgress: createCleanupProgressReporter(pluginId),
            });
            if (result.status !== 'completed') {
              throw new PluginOperationError('unknown', result.error, { pluginId });
            }
            return { success: true, data: { releasedBytes: result.releasedBytes } };
          } finally {
            endCleanup(pluginId);
          }
        },
      });
    } catch (error) {
      logger.error('[plugins:cleanup-data] failed:', error);
      return { success: false, error: classifyPluginOperationError(error, pluginId) };
    }
  });

  ipc.handle('plugins:stop-cleanup', async (_event, rawPluginId: unknown) => {
    const pluginId = parsePluginId(rawPluginId, 'plugins:stop-cleanup');
    const controller = cleanupAbortControllers.get(pluginId);
    if (!controller) return { success: false, error: classifyPluginOperationError(new Error('当前没有正在进行的数据清理'), pluginId) };
    controller.abort();
    return { success: true };
  });

  ipc.handle('plugins:reveal-data', async (_event, rawPluginId: unknown) => {
    const pluginId = parsePluginId(rawPluginId, 'plugins:reveal-data');
    try {
      const descriptor = resolvePluginCleanupDescriptor(pluginId);
      if (!descriptor || !declaresCleanableData(descriptor.manifest)) {
        throw new PluginOperationError('source-unavailable', `找不到插件 ${pluginId} 的可信清理声明`, { pluginId });
      }
      // 清理与定位必须指向同一数据根。只把已存在的路径交给 Desktop。
      await fileReveal.revealInFileManager(await fs.promises.realpath(descriptor.dataRoot));
      return { success: true };
    } catch (error) {
      logger.error('[plugins:reveal-data] failed:', error);
      return { success: false, error: classifyPluginOperationError(error, pluginId) };
    }
  });

  function enrichStates(states: ReturnType<PluginStateService['listStates']>): ReturnType<PluginStateService['listStates']> {
    return enrichPluginStates(
      states,
      resolveBundledPluginRoot(),
      state => schedulePluginDataSummary(state, getDb(), publishPluginDataChanged),
    );
  }

  async function uninstallWithData(
    pluginId: string,
    descriptor: NonNullable<ReturnType<typeof resolvePluginCleanupDescriptor>>,
    uninstallRuntime: Parameters<typeof uninstallPluginAndDeleteData>[1],
  ) {
    const controller = new AbortController();
    try {
      return await uninstallPluginAndDeleteData({
        db: getDb(),
        pluginId,
        dataRoot: descriptor.dataRoot,
        dataStorage: descriptor.manifest.dataStorage,
        ownedTables: descriptor.manifest.ownedTables,
        citationSourceNamespace: descriptor.citationSourceNamespace,
        signal: controller.signal,
        onStarted: () => {
          cleanupAbortControllers.set(pluginId, controller);
          beginCleanup(pluginId);
        },
        onProgress: createCleanupProgressReporter(pluginId),
      }, uninstallRuntime);
    } finally {
      endCleanup(pluginId);
    }
  }

  return { enrichStates, uninstallWithData };
}

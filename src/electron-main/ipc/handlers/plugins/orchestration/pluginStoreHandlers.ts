import path from 'node:path';
import fs from 'node:fs';
import type { BackendRendererIpcStyleRegistrarPort } from '../../../../../app-hosts/linnya/adapters/backend-renderer-requests';
import type { PluginStateService } from '../../../../../features/plugins/infrastructure/sqlite/plugin-state.service';
import { listRegisteredBackendPluginMetas } from '../../../../../app-hosts/linnya/plugin-registry/builtin';
import { pluginDiagnostics } from '../../../../../app-hosts/linnya/plugin-registry/diagnostics';
import {
  readBackendDirectPluginDirsFromEnv,
  readDirectPluginDirsFromEnv,
  readJsonFile,
} from '../../../../plugins/loader/pluginLayout';
import {
  buildPluginStoreList,
  isPluginVisibleInStore,
} from '../../../../../features/plugins/store/functions/buildPluginStoreList';
import { buildPluginStoreDetail } from '../../../../plugins/store/pluginStoreDetail';
import type { PluginCatalogSource } from '../../../../../features/plugins/catalog/functions/resolvePluginCatalogSource';
import type { PluginActiveVersionService } from '../../../../../features/plugins/infrastructure/sqlite/plugin-active-version.service';
import { backendPluginRegistry } from '../../../../../app-hosts/linnya/plugin-registry/registry';
import { parsePluginManifest, pluginMetaFromManifest, type PluginMeta, type PluginRemoteCatalogResult } from '@app/schemas';
import { listPluginDeclarationMetas } from '../../../../../features/plugins/install/infrastructure/readPluginDeclarations';
import { listBundledPluginManifestIds, listBundledPluginMetas } from '../../../../plugins/loader/pluginRuntimeBootstrap';

import type { PluginRemoteWork } from '../../../../../features/plugins/install/orchestration/createPluginRemoteWork';
import { classifyPluginOperationError, parsePluginId, pluginRequestLogger as logger } from '../functions/pluginRequestErrors';
import { readRemoteCatalog } from './pluginRemoteCatalog';

type PluginStates = ReturnType<PluginStateService['listStates']>;

export function resolveBundledPluginRoot(): string | null {
  return (
    process.env.LINNYA_RESOLVED_BUNDLED_PLUGIN_ROOT ??
    process.env.LINNYA_BUNDLED_PLUGIN_ROOT ??
    null
  );
}

export function listKnownPluginMetas(
  pendingUpgrades: ReturnType<PluginActiveVersionService['listPendingUpgrades']> = [],
): PluginMeta[] {
  const metas = listRegisteredBackendPluginMetas();
  const seen = new Set(metas.map(meta => meta.id));
  const bundledRoot = resolveBundledPluginRoot();
  const userPluginRoot = process.env.LINNYA_PLUGIN_ROOT;
  // 随包插件与安装包内声明的远程分发插件都是“已知插件”：未安装时也能展示、统计资料与清理。
  const candidates = [
    ...(bundledRoot ? listBundledPluginMetas(bundledRoot) : []),
    ...listPluginDeclarationMetas(process.env.LINNYA_RESOLVED_PLUGIN_DECLARATION_ROOT),
  ];
  for (const meta of candidates) {
    if (!seen.has(meta.id)) {
      seen.add(meta.id);
      metas.push(meta);
    }
  }
  if (userPluginRoot) {
    const resolvedRoot = path.resolve(userPluginRoot);
    for (const pending of pendingUpgrades) {
      if (seen.has(pending.pluginId)) continue;
      try {
        const versionDir = path.resolve(resolvedRoot, pending.pluginId, pending.version);
        const relative = path.relative(resolvedRoot, versionDir);
        if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) continue;
        const manifestPath = path.join(versionDir, 'plugin.json');
        if (!fs.existsSync(manifestPath)) continue;
        const manifest = parsePluginManifest(readJsonFile(manifestPath));
        if (manifest.id !== pending.pluginId || manifest.version !== pending.version) continue;
        seen.add(manifest.id);
        metas.push(pluginMetaFromManifest(manifest, { builtin: false }));
      } catch (error) {
        logger.warn(`[plugins:known] 读取待迁移插件 ${pending.pluginId}@${pending.version} manifest 失败`, error);
      }
    }
  }
  return metas;
}

export function listDisplayPluginStates(service: PluginStateService, pendingUpgrades: ReturnType<PluginActiveVersionService['listPendingUpgrades']>): ReturnType<PluginStateService['listStates']> {
  return service.listStates(listKnownPluginMetas(pendingUpgrades)).map(state => {
    if (state.state === 'missing') return state;
    const pending = pendingUpgrades.find(row => row.pluginId === state.meta.id);
    if (pending) return { ...state, pendingRestartVersion: pending.version, awaitingMigration: true };
    const installed = service.getInstalledRecord(state.meta.id);
    if (backendPluginRegistry.has(state.meta.id)) {
      // 远程更新已激活但后端仍是旧版本：商店按已安装版本判断是否还有更新，避免重启前一直显示“更新”。
      return installed?.installed && installed.version !== state.meta.version
        ? { ...state, pendingRestartVersion: installed.version }
        : state;
    }
    return {
      ...state,
      meta: { ...state.meta, version: installed?.version ?? state.meta.version },
      runtimeUnavailable: true,
    };
  });
}

export function registerPluginStoreHandlers(options: {
  ipc: BackendRendererIpcStyleRegistrarPort;
  applicationVersion: string;
  displayPluginStates: () => PluginStates;
  enrichStates: (states: PluginStates) => PluginStates;
  remoteSource: PluginCatalogSource | null;
  remoteWork: PluginRemoteWork;
}): void {
  const { ipc, applicationVersion, displayPluginStates, enrichStates, remoteSource, remoteWork } = options;

  ipc.handle('plugins:store-list', async () => {
    try {
      const states = enrichStates(displayPluginStates());
      const bundledPluginRoot = resolveBundledPluginRoot();
      const bundledPluginIds = bundledPluginRoot
        ? new Set(listBundledPluginManifestIds(bundledPluginRoot))
        : new Set<string>();
      return {
        success: true,
        data: {
          items: buildPluginStoreList(states, { bundledPluginIds }),
          remoteServiceEnabled: remoteSource !== null,
        },
      };
    } catch (error) {
      logger.error('[plugins:store-list] failed:', error);
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipc.handle('plugins:remote-catalog', async () => {
    if (!remoteSource) {
      return { success: true, data: { status: 'disabled' } satisfies PluginRemoteCatalogResult };
    }
    const source = remoteSource;
    try {
      return { success: true, data: await remoteWork.run(signal => readRemoteCatalog(applicationVersion, source, signal)) };
    } catch (error) {
      return { success: false, error: classifyPluginOperationError(error) };
    }
  });

  ipc.handle('plugins:get-detail', async (_event, rawPluginId: unknown) => {
    try {
      const pluginId = parsePluginId(rawPluginId, 'plugins:get-detail');
      const directPluginDirs = [
        ...new Set([...readBackendDirectPluginDirsFromEnv(), ...readDirectPluginDirsFromEnv()]),
      ];
      const states = enrichStates(displayPluginStates().filter(item => item.meta.id === pluginId));
      const state = states.find(item => item.meta.id === pluginId);
      if (!state) {
        throw new Error(`未知插件: ${pluginId}`);
      }
      if (!isPluginVisibleInStore(state)) {
        throw new Error(`插件不在商店中: ${pluginId}`);
      }
      const bundledPluginRoot = resolveBundledPluginRoot();
      return {
        success: true,
        data: buildPluginStoreDetail(state, {
          pluginRoot: process.env.LINNYA_PLUGIN_ROOT,
          directPluginDirs,
          bundledPluginRoot,
          declarationRoot: process.env.LINNYA_RESOLVED_PLUGIN_DECLARATION_ROOT,
          reportDiagnostic: diagnostic => {
            pluginDiagnostics.record({
              level: 'warn',
              pluginId: diagnostic.pluginId,
              capability: null,
              message: diagnostic.message,
            });
          },
        }),
      };
    } catch (error) {
      logger.error('[plugins:get-detail] failed:', error);
      return { success: false, error: classifyPluginOperationError(error) };
    }
  });
}

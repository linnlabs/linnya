import { LOCAL_FILE_LINKS_ADMISSION } from '@app/schemas';
import { createLocalFileLinksAdmission } from '../../../../app-hosts/linnya/plugin-registry/localFileLinksAdmission';
import { mapTrustedRendererApplicationSurfaces, type ApplicationSurfaceTrustInput } from '../../../../app-hosts/linnya/plugin-registry/rendererApplicationSurfaceTrust';
import { getRegisteredBackendPluginDirectory } from '../../../../app-hosts/linnya/plugin-registry/builtin';
import type { BackendRuntimeOwner } from '../../../../app-hosts/linnya/backend-runtime/orchestration/backendRuntimeOwner';
import type { BackendRendererIpcStyleRegistrarPort } from '../../../../app-hosts/linnya/adapters/backend-renderer-requests';
import type { BackendRendererIntegrationPort, DesktopFileRevealPort } from '../../../../app-hosts/linnya/desktop-capabilities';
import { PluginStateService } from '../../../../features/plugins/infrastructure/sqlite/plugin-state.service';
import {
  ensureBuiltinBackendPluginsRegistered,
  listRegisteredBackendPluginMetas,
  resetBackendPluginRegistrationForRuntimeChange,
  registerRegisteredBackendPluginIpcHandlers,
  syncRegisteredBackendPluginRuntimeResources,
  drainBackendPluginRuntimeForRemoval,
} from '../../../../app-hosts/linnya/plugin-registry/builtin';
import { getRuntimeEnabledPluginIds, isPluginRuntimeDatabaseReady, isPluginRuntimeEnabled } from '../../../../app-hosts/linnya/plugin-registry/pluginRuntimeState';
import { pluginDiagnostics } from '../../../../app-hosts/linnya/plugin-registry/diagnostics';
import { toolRegistry } from '../../../../app-hosts/linnya/adapters/tools/toolRegistry';
import { clearRegisteredAgentTaskCache } from '../../../../app-hosts/linnya/agent-registry/agentTaskResolver';
import {
  readBackendDirectPluginDirsFromEnv,
  readDirectPluginDirsFromEnv,
} from '../../../plugins/loader/pluginLayout';
import {
  discoverOfficialPluginPackageDirsFromWorkspace,
  listRendererPluginEntriesFromLayout,
  shouldPreferSourceRendererPluginEntriesForEnvironment,
} from '../../../plugins/loader/rendererPluginEntries';
import { isPluginVisibleInStore } from '../../../../features/plugins/store/functions/buildPluginStoreList';
import { uninstallPluginLifecycle } from '../../../../features/plugins/install/orchestration/uninstallPluginLifecycle';
import { installPluginFromRemoteAndActivate } from '../../../../features/plugins/install/orchestration/installPluginFromRemoteAndActivate';
import { installPluginFromBundledAndActivate } from '../../../../features/plugins/install/orchestration/installPluginFromBundledAndActivate';
import { createPluginRemoteWork } from '../../../../features/plugins/install/orchestration/createPluginRemoteWork';
import { checkPluginUpdateFromRemote } from '../../../../features/plugins/install/orchestration/installPluginUpdate';
import {
  resolvePluginCatalogSource,
  resolveTrustedPluginCatalogKeys,
  type PluginCatalogSource,
} from '../../../../features/plugins/catalog/functions/resolvePluginCatalogSource';
import { runPluginLifecycleOperationSerially } from '../../../../features/plugins/install/orchestration/pluginLifecycleSerialExecutor';
import { resolveDiskPluginUpgradePlan } from '../../../plugins/install/diskPluginUpgradePlan';
import { getRunDescriptorStore, getRunSupervisor } from '../../../services/agentRuntimeSingletons';
import { SqliteToolResultReceipts } from '../../../../app-hosts/linnya/adapters/persistence/execution-commit';
import { runCompletesWithoutModel } from '../../../../app-hosts/linnya/application/run-resumption/functions/runCompletesWithoutModel';
import { retainsScopedRunAfterPluginChange } from '../../../../app-hosts/linnya/application/run-resumption/functions/runtimeCompatibility';
import { cancelActiveRunsForPluginRuntimeChange } from '../../../../app-hosts/linnya/plugin-registry/pluginRuntimeRunInvalidation';
import {
  assertBackendPluginCanDeactivate,
  beginBackendPluginDeactivation,
} from '../../../../app-hosts/linnya/plugin-registry/runtimeEffectRuntime';
import { settlePluginCliBeforeRestart } from '../../../../app-hosts/linnya/plugin-registry/pluginCliInvocationRuntime';
import { PluginActiveVersionService } from '../../../../features/plugins/infrastructure/sqlite/plugin-active-version.service';
import { backendPluginRegistry } from '../../../../app-hosts/linnya/plugin-registry/registry';
import { isTrustedKnowledgeResourceSource } from '../../../../app-hosts/linnya/plugin-registry/knowledgeResourceAdmission';
import { RENDERER_UI_VERSION } from '@linnya/renderer-ui/version';
import type { DistributionIdentity } from '../../../../shared/distribution-identity';
import { resolvePluginCleanupDescriptor } from '../../../../app-hosts/linnya/plugin-registry/pluginDataRoot';
import { hasPendingPluginDataCleanup, hasPluginUserData } from '../../../../features/plugins/infrastructure/cleanup/pluginDataCleanup';
import { listOnDemandPluginDeclarations } from '../../../../features/plugins/install/infrastructure/readPluginDeclarations';
import { restoreDeclaredPluginsWithUserData } from '../../../../features/plugins/install/orchestration/restoreDeclaredPluginsWithUserData';
import { listBundledPluginManifestIds, stageBundledPluginForExplicitInstall } from '../../../plugins/loader/pluginRuntimeBootstrap';
import { PluginOperationError } from '../../../../features/plugins/install/definitions/pluginOperationError';

import { classifyPluginOperationError, parsePluginId, pluginRequestLogger as logger, throwPluginOperationResultFailure } from './functions/pluginRequestErrors';
import { createCatalogReleaseSource, createOfficialRuntimeInstaller } from './orchestration/pluginRemoteCatalog';
import { declaresCleanableData, invalidatePluginDataSummary, registerPluginDataHandlers } from './orchestration/pluginDataHandlers';
import { listDisplayPluginStates, listKnownPluginMetas, registerPluginStoreHandlers, resolveBundledPluginRoot } from './orchestration/pluginStoreHandlers';

async function syncPluginRuntimeState(options: {
  reinitializeTools: boolean;
  runtimeOwner: BackendRuntimeOwner;
}): Promise<void> {
  // 中文说明：后端模型可见能力现在直接查 DB；写库后仍需重建 ToolRegistry，
  // 让工具描述/参数枚举立刻按最新 enabled 状态收缩；平台运行态资源也必须同步卸载，
  // 避免禁用插件后继续保留 sandbox profile / hidden worker / 全局 adapter。
  await syncRegisteredBackendPluginRuntimeResources();
  registerRegisteredBackendPluginIpcHandlers(options.runtimeOwner);
  if (options.reinitializeTools) {
    toolRegistry.reinitialize();
    clearRegisteredAgentTaskCache();
  }
}

function shouldPreferSourceRendererPluginEntries(packaged: boolean): boolean {
  const rawMode = process.env.LINNYA_PLUGIN_RENDERER_BUNDLE;
  if (rawMode && rawMode !== 'inline' && rawMode !== 'disk') {
    logger.warn(
      `[plugins:renderer-entries] 未知 renderer 插件加载模式，已按开发态源码入口处理: ${rawMode}`
    );
  }
  return shouldPreferSourceRendererPluginEntriesForEnvironment({
    rendererBundleMode: rawMode,
    nodeEnv: process.env.NODE_ENV,
    linnyaDevMode: process.env.LINNYA_DEV_MODE,
    appIsPackaged: packaged,
  });
}

export async function registerPluginsHandlers(input: {
  readonly runtimeOwner: BackendRuntimeOwner;
  readonly ipc: BackendRendererIpcStyleRegistrarPort;
  readonly applicationVersion: string;
  readonly packaged: boolean;
  readonly distributionIdentity: DistributionIdentity;
  readonly fileReveal: DesktopFileRevealPort;
  readonly rendererIntegration: Pick<
    BackendRendererIntegrationPort,
    'publishPluginsChanged' | 'publishPluginDataChanged' | 'publishPluginInstallProgress'
  >;
}): Promise<void> {
  const databaseService = input.runtimeOwner.getServices().databaseService;
  if (!databaseService) {
    logger.error('DatabaseService 不可用，插件 IPC 未注册');
    throw new Error('[plugins:init] DatabaseService 不可用');
  }

  if (!isPluginRuntimeDatabaseReady()) {
    throw new Error('[plugins:init] 插件运行态数据库尚未由 ServiceInitializer 注入');
  }
  const getService = () => new PluginStateService(databaseService.getDb());
  const getDb = () => databaseService.getDb();
  const activeVersions = new PluginActiveVersionService(getDb());
  const displayPluginStates = () => listDisplayPluginStates(getService(), activeVersions.listPendingUpgrades());
  let runtimeTransitionTail = Promise.resolve();
  function transitionRuntime<T>(operation: () => Promise<T>): Promise<T> {
    // 按插件排队不保护共享注册表。状态提交和运行态同步必须使用同一条队列，
    // 否则同步拿到的启用列表会在 await 之后把另一个刚卸载的插件重新启动。
    const result = runtimeTransitionTail.then(operation);
    runtimeTransitionTail = result.then(() => {}, () => {});
    return result;
  }
  async function reconcileRunsForPluginChange(
    pluginId: string, operation: string,
    options: { preserveUnscoped: boolean; removing?: boolean; registration?: 'unavailable' | 'pending-restart' },
  ): Promise<void> {
    const enabled = new Set(getRuntimeEnabledPluginIds());
    if (options.removing) enabled.delete(pluginId);
    await cancelActiveRunsForPluginRuntimeChange({
      pluginId, operation, supervisor: getRunSupervisor(),
      preservesRun: async (runId, status) => {
        const descriptor = await getRunDescriptorStore()?.load(runId);
        const call = descriptor?.options?.host_tool_call;
        // 旧后端仍服务且当前调用只剩交付。停用、卸载、暂停后的重试仍走各自的准入规则。
        if (options.registration === 'pending-restart' && status === 'running'
          && runCompletesWithoutModel(descriptor?.options) && call?.tool_name === 'plugin_cli'
          && call.args.plugin_id === pluginId && new SqliteToolResultReceipts(getDb()).hasReturnedHostCall(runId, call.tool_name))
          return true;
        if (!descriptor?.compatibility.scope) return options.preserveUnscoped;
        if (options.registration === 'unavailable') return false;
        // 旧代码仍在服务。原调用若用到了待换版插件，其磁盘数据可能已迁移，不能继续使用旧能力。
        if (options.registration === 'pending-restart' && descriptor.compatibility.plugins.some(p => p.id === pluginId)) return false;
        return retainsScopedRunAfterPluginChange(descriptor, enabled);
      },
    });
  }
  const remoteWork = createPluginRemoteWork();
  input.runtimeOwner.registerPluginRemoteWork(remoteWork);
  /** 正在下载的远程安装；只覆盖 run() 内的下载阶段，排队中的安装没有控制器，取消请求返回 cancelled=false。 */
  const remoteInstallAbortControllers = new Map<string, AbortController>();
  /** 远程来源在注册时确定：官方 Desktop 用官方 catalog；源码运行可用开发 catalog；都不满足时为 null，不发请求。 */
  const remoteSource = resolvePluginCatalogSource({ identity: input.distributionIdentity, env: process.env });
  const trustedCatalogKeys = resolveTrustedPluginCatalogKeys({ identity: input.distributionIdentity, env: process.env });
  const pluginData = registerPluginDataHandlers({
    ipc: input.ipc,
    getDb,
    fileReveal: input.fileReveal,
    publishPluginDataChanged: pluginId => input.rendererIntegration.publishPluginDataChanged(pluginId),
  });

  function assertPluginCanInstall(pluginId: string): void {
    if (hasPendingPluginDataCleanup(getDb(), pluginId)) {
      throw new PluginOperationError('unknown', '请先完成插件数据清理，再安装插件', { pluginId });
    }
  }

  // 中文说明：内置插件登记由 DatabaseService 的 PluginLifecycleBootstrap 负责；
  // IPC 入口重建工具集合，避免启动早期读取过工具表时继续使用旧 schema。
  await syncPluginRuntimeState({ reinitializeTools: true, runtimeOwner: input.runtimeOwner });

  input.ipc.handle('plugins:list', async () => {
    try {
      return {
        success: true,
        data: displayPluginStates(),
      };
    } catch (error) {
      logger.error('[plugins:list] failed:', error);
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  registerPluginStoreHandlers({
    ipc: input.ipc,
    applicationVersion: input.applicationVersion,
    displayPluginStates,
    enrichStates: pluginData.enrichStates,
    remoteSource,
    remoteWork,
  });

  input.ipc.handle('plugins:diagnostics', async () => {
    try {
      return { success: true, data: pluginDiagnostics.list() };
    } catch (error) {
      logger.error('[plugins:diagnostics] failed:', error);
      return { success: false, error: classifyPluginOperationError(error) };
    }
  });

  const links = createLocalFileLinksAdmission({
    meta: id => backendPluginRegistry.listMeta().find(meta => meta.id === id),
    directory: getRegisteredBackendPluginDirectory,
    enabled: isPluginRuntimeEnabled,
  });
  input.ipc.handle(LOCAL_FILE_LINKS_ADMISSION, (_event, token) => links.resolve(token));
  input.ipc.handle('plugins:renderer-entries', async () => {
    try {
      const knownPluginIds = new Set(listRegisteredBackendPluginMetas().map(meta => meta.id));
      const enabledIds = new Set(
        [...getRuntimeEnabledPluginIds()].filter(pluginId => knownPluginIds.has(pluginId))
      );
      const directPluginDirs = readDirectPluginDirsFromEnv();
      const officialPluginPackageDirs = [
        ...new Set([
          ...discoverOfficialPluginPackageDirsFromWorkspace(process.cwd(), [...knownPluginIds]),
          ...readBackendDirectPluginDirsFromEnv(),
        ]),
      ];
      const preferSourceEntries = shouldPreferSourceRendererPluginEntries(input.packaged);
      const entries = listRendererPluginEntriesFromLayout({
        pluginRoot: process.env.LINNYA_PLUGIN_ROOT,
        directPluginDirs,
        officialPluginPackageDirs,
        preferSourceEntries,
        enabledIds,
        reportDiagnostic: diagnostic => {
          pluginDiagnostics.record({
            level: 'warn',
            pluginId: diagnostic.pluginId,
            capability: null,
            message: diagnostic.message,
          });
        },
      });
      const trust: ApplicationSurfaceTrustInput = {
        packaged: input.packaged,
        workspaceRoot: process.cwd(),
        backendDirectDirs: input.packaged ? [] : readBackendDirectPluginDirsFromEnv(),
        bundledPluginRoot: process.env.LINNYA_RESOLVED_BUNDLED_PLUGIN_ROOT,
        trustedCatalogKeys,
        getRegisteredPluginDirectory: getRegisteredBackendPluginDirectory,
        recordDiagnostic: diagnostic => pluginDiagnostics.record({
          level: 'error',
          pluginId: diagnostic.pluginId,
          capability: null,
          message: diagnostic.message,
        }),
      };
      return {
        success: true,
        data: links.attach(mapTrustedRendererApplicationSurfaces(entries, trust), trust),
      };
    } catch (error) {
      logger.error('[plugins:renderer-entries] failed:', error);
      return { success: false, error: classifyPluginOperationError(error) };
    }
  });

  input.ipc.handle(
    'plugins:set-enabled',
    async (_event, rawPluginId: unknown, enabled: boolean) => {
      try {
        const pluginId = parsePluginId(rawPluginId, 'plugins:set-enabled');
        return await runPluginLifecycleOperationSerially({
          pluginId,
          operation: 'set-enabled',
          run: () => transitionRuntime(async () => {
            const service = getService();
            if (activeVersions.listPendingUpgrades().some(row => row.pluginId === pluginId)) {
              throw new PluginOperationError('unknown', '插件正在等待重启迁移，请重启 Linnya 后再更改启用状态', { pluginId });
            }
            if (enabled && !backendPluginRegistry.has(pluginId)) {
              throw new PluginOperationError('source-unavailable', '插件后端未加载，不能启用', { pluginId });
            }
            if (!enabled) assertBackendPluginCanDeactivate(pluginId);
            const scopedLifecycle = isTrustedKnowledgeResourceSource(pluginId);
            service.setEnabled(pluginId, enabled, listRegisteredBackendPluginMetas());
            if (!enabled) {
              links.revoke(pluginId);
              beginBackendPluginDeactivation(pluginId);
              if (scopedLifecycle) toolRegistry.withdrawPluginTools(pluginId);
            }
            await reconcileRunsForPluginChange(pluginId, enabled ? '启用' : '禁用', {
              preserveUnscoped: scopedLifecycle,
            });
            await syncPluginRuntimeState({
              reinitializeTools: true,
              runtimeOwner: input.runtimeOwner,
            });
            if (enabled) toolRegistry.restorePluginTools(pluginId);
            input.rendererIntegration.publishPluginsChanged();
            return { success: true };
          }),
        });
      } catch (error) {
        logger.error('[plugins:set-enabled] failed:', error);
        return { success: false, error: classifyPluginOperationError(error, typeof rawPluginId === 'string' ? rawPluginId : undefined) };
      }
    }
  );

  input.ipc.handle('plugins:checkRemoteUpdate', async (_event, rawPluginId: unknown) => {
    try {
      if (!remoteSource) {
        throw new PluginOperationError('source-unavailable', '当前版本暂不提供插件远程安装和更新，请使用随包插件');
      }
      const source = remoteSource;
      const pluginId = parsePluginId(rawPluginId, 'plugins:checkRemoteUpdate');
      const service = getService();
      const pendingUpgrades = activeVersions.listPendingUpgrades();
      const states = service.listStates(listKnownPluginMetas(pendingUpgrades));
      const state = states.find(item => item.meta.id === pluginId);
      if (!state) {
        throw new Error(`未知插件: ${pluginId}`);
      }
      if (!isPluginVisibleInStore(state)) {
        throw new Error(`插件不在商店中: ${pluginId}`);
      }
      const installedRecord = service.getInstalledRecord(pluginId);
      const pendingUpgrade = pendingUpgrades.find(row => row.pluginId === pluginId);
      const result = await remoteWork.run(signal => checkPluginUpdateFromRemote({
        pluginId,
        signal,
        releaseSource: createCatalogReleaseSource(pluginId, source),
        appVersion: input.applicationVersion,
        rendererUiVersion: RENDERER_UI_VERSION,
        currentVersion: pendingUpgrade?.version ?? (installedRecord?.installed ? installedRecord.version : null),
      }));
      if (result.status === 'failed') throwPluginOperationResultFailure(result);
      return {
        success: true,
        data: result,
      };
    } catch (error) {
      logger.error('[plugins:checkRemoteUpdate] failed:', error);
      return { success: false, error: classifyPluginOperationError(error, typeof rawPluginId === 'string' ? rawPluginId : undefined) };
    }
  });

  /** 远程安装的完整生命周期：串行、下载与激活、运行态同步；IPC 与“有资料自动恢复”共用。 */
  async function runRemotePluginInstall(pluginId: string, source: PluginCatalogSource) {
    return remoteWork.run(stopSignal => runPluginLifecycleOperationSerially({
      pluginId,
      operation: 'install-from-remote',
      async run() {
        // 排队期间 App 可能已开始退出。
        stopSignal.throwIfAborted();
        assertPluginCanInstall(pluginId);
        const userPluginRoot = process.env.LINNYA_PLUGIN_ROOT;
        if (!userPluginRoot) {
          throw new PluginOperationError('source-unavailable', '插件目录未初始化，不能远程安装插件', { pluginId });
        }
        const db = getDb();
        const knownPlugins = listKnownPluginMetas();
        // 安装前的运行事实：插件未处于安装状态时，进程里即使还登记着旧版本，它的运行效果也已撤下。
        const wasInstalled = getService().getInstalledRecord(pluginId)?.installed === true;
        const registeredVersion = listRegisteredBackendPluginMetas().find(meta => meta.id === pluginId)?.version;
        assertBackendPluginCanDeactivate(pluginId);
        const scopedLifecycle = isTrustedKnowledgeResourceSource(pluginId);
        const controller = new AbortController();
        remoteInstallAbortControllers.set(pluginId, controller);
        let result: Awaited<ReturnType<typeof installPluginFromRemoteAndActivate>>;
        try {
          result = await installPluginFromRemoteAndActivate({
            db,
            userPluginRoot,
            pluginId,
            releaseSource: createCatalogReleaseSource(pluginId, source),
            installRuntimes: createOfficialRuntimeInstaller(pluginId, userPluginRoot, source),
            // 官方来源只有已验签 catalog；不随包的官方插件首次安装时按下载内容登记。
            allowCatalogListedPlugins: true,
            readRegisteredBackendVersion: () => backendPluginRegistry.listMeta().find(meta => meta.id === pluginId)?.version,
            appVersion: input.applicationVersion,
            rendererUiVersion: RENDERER_UI_VERSION,
            knownPlugins,
            resolveUpgradePlan: resolveDiskPluginUpgradePlan,
            recordDiagnostic: diagnostic => pluginDiagnostics.record(diagnostic),
            signal: AbortSignal.any([controller.signal, stopSignal]),
            onProgress: progress => input.rendererIntegration.publishPluginInstallProgress({ pluginId, progress }),
          });
        } finally {
          if (remoteInstallAbortControllers.get(pluginId) === controller) remoteInstallAbortControllers.delete(pluginId);
        }
        if (result.status === 'failed') {
          throwPluginOperationResultFailure(result);
        }
        if (result.status === 'awaiting-restart') {
          // SQLite 暂存意图先封闭目标入口；排空该插件在途 CLI 后回收其运行态资源，其它插件的 CLI/运行维持原装配。
          input.rendererIntegration.publishPluginsChanged();
          await settlePluginCliBeforeRestart(pluginId, stopSignal);
          if (remoteWork.stopped) return result;
          invalidatePluginDataSummary(pluginId);
          await transitionRuntime(async () => {
            if (scopedLifecycle) toolRegistry.withdrawPluginTools(pluginId);
            await syncPluginRuntimeState({
              reinitializeTools: true,
              runtimeOwner: input.runtimeOwner,
            });
            input.rendererIntegration.publishPluginsChanged();
          });
          return result;
        }
        // App 正在退出：安装已提交，不再启动插件运行资源，下次启动加载。
        if (remoteWork.stopped) return result;
        // 安装前打开过详情会缓存“未安装”时的资料摘要；与随包安装一致，安装后立即失效。
        invalidatePluginDataSummary(pluginId);
        // 没有在运行的旧代码时可直接按新 artifact 登记、不必重启：本次运行从未加载过该插件（首次安装），
        // 或卸载后重新安装了不同版本（旧版本仍在登记表里，但运行效果已撤下，继续沿用会让模块与目录不一致）。
        const firstLoad = result.status === 'installed'
          && (registeredVersion === undefined || (!wasInstalled && registeredVersion !== result.version));
        return transitionRuntime(async () => {
          let registeredNow = false;
          if (firstLoad) {
            try {
              resetBackendPluginRegistrationForRuntimeChange();
              ensureBuiltinBackendPluginsRegistered({ applicationVersion: input.applicationVersion, requireComplete: true });
              registeredNow = listRegisteredBackendPluginMetas().some(meta => meta.id === pluginId && meta.version === result.version);
            } catch (error) {
              // 安装已经提交；登记失败只意味着需要重启，下次启动会从 active artifact 注册。
              logger.error('[plugins:installFromRemote] installed but registration refresh failed:', error);
            }
          }
          if (result.status === 'installed') {
            // 下载期间其它插件可能刷新共享注册表。在运行态队列内读取实际版本，冷启动恢复会重新核对新贡献。
            const serving = backendPluginRegistry.listMeta().find(meta => meta.id === pluginId);
            let registration: 'unavailable' | 'pending-restart' | undefined;
            if (isPluginRuntimeEnabled(pluginId)) {
              if (!serving || (firstLoad && !registeredNow)) registration = 'unavailable';
              else if (serving.version !== result.version) registration = 'pending-restart';
            }
            await reconcileRunsForPluginChange(pluginId, '安装/升级', {
              preserveUnscoped: scopedLifecycle, registration,
            });
          }
          await syncPluginRuntimeState({
            reinitializeTools: true,
            runtimeOwner: input.runtimeOwner,
          });
          toolRegistry.restorePluginTools(pluginId);
          input.rendererIntegration.publishPluginsChanged();
          return registeredNow && result.status === 'installed' ? { ...result, restartRequired: false } : result;
        });
      },
    }));
  }

  input.ipc.handle('plugins:installFromRemote', async (_event, rawPluginId: unknown) => {
    try {
      if (!remoteSource) {
        throw new Error('当前版本暂不提供插件远程安装和更新，请使用随包插件');
      }
      const pluginId = parsePluginId(rawPluginId, 'plugins:installFromRemote');
      return { success: true, data: await runRemotePluginInstall(pluginId, remoteSource) };
    } catch (error) {
      logger.error('[plugins:installFromRemote] failed:', error);
      return { success: false, error: classifyPluginOperationError(error) };
    }
  });

  input.ipc.handle('plugins:cancelRemoteInstall', async (_event, rawPluginId: unknown) => {
    try {
      const pluginId = parsePluginId(rawPluginId, 'plugins:cancelRemoteInstall');
      const controller = remoteInstallAbortControllers.get(pluginId);
      controller?.abort(new PluginOperationError('cancelled', '已取消下载插件', { pluginId }));
      return { success: true, data: { cancelled: controller !== undefined } };
    } catch (error) {
      return { success: false, error: classifyPluginOperationError(error) };
    }
  });

  input.ipc.handle('plugins:installBundled', async (_event, rawPluginId: unknown) => {
    try {
      const pluginId = parsePluginId(rawPluginId, 'plugins:installBundled');
      const bundledPluginRoot = resolveBundledPluginRoot();
      if (!bundledPluginRoot || !listBundledPluginManifestIds(bundledPluginRoot).includes(pluginId)) {
        throw new PluginOperationError('source-unavailable', `当前版本没有可用的随包插件 artifact: ${pluginId}`, { pluginId });
      }
      return await runPluginLifecycleOperationSerially({
        pluginId,
        operation: 'install-from-bundled',
        run: () => transitionRuntime(async () => {
          assertPluginCanInstall(pluginId);
          const userPluginRoot = process.env.LINNYA_PLUGIN_ROOT;
          if (!userPluginRoot) {
            throw new PluginOperationError('source-unavailable', '插件目录未初始化，不能从随包安装插件', { pluginId });
          }
          const result = installPluginFromBundledAndActivate({
            db: databaseService.getDb(),
            userPluginRoot,
            pluginId,
            appVersion: input.applicationVersion,
            knownPlugins: listKnownPluginMetas(),
            stageBundledPlugin: () => stageBundledPluginForExplicitInstall({
              bundledPluginRoot,
              userPluginRoot,
              pluginId,
            }),
            resolveUpgradePlan: resolveDiskPluginUpgradePlan,
            recordDiagnostic: diagnostic => pluginDiagnostics.record(diagnostic),
          });
          if (result.status === 'failed') {
            throwPluginOperationResultFailure(result);
          }
          invalidatePluginDataSummary(pluginId);
          if (result.restartRequired) return { success: true, data: result };
          try {
            resetBackendPluginRegistrationForRuntimeChange();
            ensureBuiltinBackendPluginsRegistered({
              applicationVersion: input.applicationVersion,
              requireComplete: true,
            });
            await reconcileRunsForPluginChange(pluginId, '安装', { preserveUnscoped: true });
            await syncPluginRuntimeState({
              reinitializeTools: true,
              runtimeOwner: input.runtimeOwner,
            });
            toolRegistry.restorePluginTools(pluginId);
            input.rendererIntegration.publishPluginsChanged();
            return { success: true, data: result };
          } catch (runtimeRefreshError) {
            // 安装编排已经提交了 SQLite、migration ledger 和 active 指针。
            // registry 刷新失败不能再伪装成“安装失败”，否则用户会重复点击并破坏已安装状态；
            // 让 Renderer 明确提示重启，下一次启动会从 active artifact 重新注册。
            logger.error('[plugins:installBundled] installed but runtime refresh failed:', runtimeRefreshError);
            return {
              success: true,
              data: { ...result, restartRequired: true },
            };
          }
        }),
      });
    } catch (error) {
      logger.error('[plugins:installBundled] failed:', error);
      return { success: false, error: classifyPluginOperationError(error, typeof rawPluginId === 'string' ? rawPluginId : undefined) };
    }
  });

  input.ipc.handle('plugins:uninstall', async (_event, rawPluginId: unknown) => {
    try {
      const isRequest = typeof rawPluginId === 'object' && rawPluginId !== null;
      const requestedPluginId = isRequest ? Reflect.get(rawPluginId, 'pluginId') : rawPluginId;
      const pluginId = parsePluginId(requestedPluginId, 'plugins:uninstall');
      const deleteData = isRequest && Reflect.get(rawPluginId, 'deleteData') === true;
      const bundledPluginRoot = resolveBundledPluginRoot();
      const hasBundledSource = bundledPluginRoot !== null
        && listBundledPluginManifestIds(bundledPluginRoot).includes(pluginId);
      if (!hasBundledSource && !remoteSource) {
        throw new PluginOperationError('source-unavailable', `当前插件没有可用的随包来源，不能卸载: ${pluginId}`, { pluginId });
      }
      return await runPluginLifecycleOperationSerially({
        pluginId,
        operation: 'uninstall',
        async run() {
          const userPluginRoot = process.env.LINNYA_PLUGIN_ROOT;
          if (!userPluginRoot) {
            throw new PluginOperationError('source-unavailable', '插件目录未初始化，不能卸载插件', { pluginId });
          }
          const cleanupDescriptor = deleteData ? resolvePluginCleanupDescriptor(pluginId) : null;
          if (deleteData && (!cleanupDescriptor || !declaresCleanableData(cleanupDescriptor.manifest))) {
            throw new PluginOperationError('source-unavailable', `找不到插件 ${pluginId} 的可信清理声明`, { pluginId });
          }
          const scopedLifecycle = isTrustedKnowledgeResourceSource(pluginId);
          const uninstallRuntime = () => transitionRuntime(async () => {
            assertBackendPluginCanDeactivate(pluginId);
            links.revoke(pluginId);
            beginBackendPluginDeactivation(pluginId);
            if (scopedLifecycle) toolRegistry.withdrawPluginTools(pluginId);
            await reconcileRunsForPluginChange(pluginId, '卸载', {
              preserveUnscoped: scopedLifecycle, removing: true,
            });
            // 删目录、删表之前，在途 CLI、运行效果和 hiddenWorker 必须已经收口。
            await drainBackendPluginRuntimeForRemoval(pluginId);
            return uninstallPluginLifecycle({
              db: getDb(),
              userPluginRoot,
              pluginId,
              knownPlugins: listKnownPluginMetas(activeVersions.listPendingUpgrades()),
            });
          });
          const result = cleanupDescriptor
            ? await pluginData.uninstallWithData(pluginId, cleanupDescriptor, uninstallRuntime)
            : await uninstallRuntime();
          if (!cleanupDescriptor) invalidatePluginDataSummary(pluginId);
          // 运行资源在删除前已经收口。卸载失败时按数据库事实重新同步：卸载没提交就把插件恢复运行，
          // 已提交只是磁盘收尾失败（下次启动补完）则保持停止。
          await transitionRuntime(async () => {
            await syncPluginRuntimeState({
              reinitializeTools: true,
              runtimeOwner: input.runtimeOwner,
            });
            if (result.status !== 'uninstalled' && isPluginRuntimeEnabled(pluginId))
              toolRegistry.restorePluginTools(pluginId);
            input.rendererIntegration.publishPluginsChanged(result.status === 'uninstalled' ? pluginId : undefined);
          });
          if (result.status !== 'uninstalled') {
            throwPluginOperationResultFailure(result);
          }
          return { success: true, data: { releasedBytes: result.releasedBytes, cleanupIncomplete: result.cleanupIncomplete } };
        },
      });
    } catch (error) {
      logger.error('[plugins:uninstall] failed:', error);
      return { success: false, error: classifyPluginOperationError(error, typeof rawPluginId === 'string' ? rawPluginId : undefined) };
    }
  });

  // 不随包的按需插件：已有资料但未安装（例如从内置该功能的旧版本升级）时，后台从已验签 catalog 自动安装。
  // 远程来源未开放时不做任何事；不阻塞启动，进度与结果照常推给商店。
  if (remoteSource) {
    const source = remoteSource;
    const declaredPluginIds = listOnDemandPluginDeclarations(process.env.LINNYA_RESOLVED_PLUGIN_DECLARATION_ROOT);
    void remoteWork.run(() => restoreDeclaredPluginsWithUserData({
      declaredPluginIds,
      shouldRestore: pluginId => {
        const db = getDb();
        const record = getService().getInstalledRecord(pluginId);
        if (record?.installed || record?.userRemoved || hasPendingPluginDataCleanup(db, pluginId)) return false;
        const descriptor = resolvePluginCleanupDescriptor(pluginId);
        return Boolean(descriptor && hasPluginUserData({ db, dataRoot: descriptor.dataRoot, dataStorage: descriptor.manifest.dataStorage }));
      },
      install: async pluginId => {
        await runRemotePluginInstall(pluginId, source);
      },
      recordDiagnostic: ({ pluginId, level, message }) => pluginDiagnostics.record({ level, pluginId, capability: null, message }),
    }));
  }
}

import { createWorkspaceWriteTransaction } from '../../../../infra/sqlite/workspaceWriteTransaction';
import * as registeredContributions from '../registeredContributions';
import { resolveEnabledIds } from '../registeredContributions';
import { AgentIdConflictError, backendPluginRegistry } from '../registry';
import { registeredBackendPluginDirectories as diskPluginDirsById } from '../registeredPluginDirectories';
import type { PluginCoreAgentTool } from '@app/schemas/plugins/manifest';
import { admitProductPluginTools, getProductPluginTools } from '../productPluginTools';
import { decorateCitationSequenceToolContext } from '../../adapters/tools/citationSequenceToolContextDecorator';
import { decorateCitationRefAllocatorToolContext } from '../../adapters/tools/citationRefAllocatorToolContextDecorator';
import { activatePendingRemoteUpgrades } from './activatePendingRemoteUpgrades';
import { platformBackendPlugin } from './platform.backend';
import { type PluginId, type PluginMeta } from '@app/schemas';
import type { PluginBackendContribution } from '../types';
import type { BackendPluginSkillResourceRootRegistration } from '../registry';
import type Database from 'better-sqlite3';
import path from 'node:path';
import { getRuntimeEnabledPluginIds, listRuntimePendingPluginUpgrades } from '../pluginRuntimeState';
import { pluginDiagnostics } from '../diagnostics';
import { isTrustedBackendAssembly } from '../backendAssemblyTrust';
import { requestsKnowledgeResources } from '../knowledgeResourceOwnership';
import { matchesCatalogInstall } from '../pluginAssemblyTrust';
import { resolveTrustedPluginCatalogKeys } from 'src/features/plugins/catalog/functions/resolvePluginCatalogSource';
import { readInstalledDistributionIdentity } from 'src/shared/distribution-identity';
import { invalidateSkillCache } from '../../../../features/skills/discovery';
import { validatePluginAgentRequiredSkills } from '../../../../features/skills/agentSkillExposure';
import { replacePluginSkillSourceRoots } from '../../../../features/skills/pluginSkillSources';
import { PluginStateService } from '../../../../features/plugins/infrastructure/sqlite/plugin-state.service';
import { PluginUpgradeRunner } from '../../../../features/plugins/infrastructure/sqlite/plugin-upgrade.runner';
import {
  activateMigratedPluginVersion,
  migratePluginVersionForActivation,
} from '../../../../features/plugins/install/orchestration/activatePluginVersionWithMigrations';
import { reconcilePluginActiveVersions } from '../../../../features/plugins/install/orchestration/reconcilePluginActiveVersions';
import { reconcileCommittedPluginUninstalls } from '../../../../features/plugins/install/orchestration/uninstallPluginLifecycle';
import { PluginActiveVersionService } from '../../../../features/plugins/infrastructure/sqlite/plugin-active-version.service';
import { ensurePluginSkillAvailabilityRegistered } from '../skillAvailability';
import { syncBackendPluginHiddenWorkers } from '../hiddenWorkerPluginRuntime';
import {
  activateDesiredBackendPluginClis,
  deactivateStaleBackendPluginClis,
} from '../pluginCliInvocationRuntime';
import {
  activateDesiredBackendPluginRuntimeEffects,
  beginStaleBackendPluginRuntimeEffects,
  deactivateStaleBackendPluginRuntimeEffects,
} from '../runtimeEffectRuntime';
import { syncBackendPluginSandboxProfiles } from '../sandboxProfileRuntime';
import { loadBackendPluginsFromDisk } from '../../../../electron-main/plugins/loader/diskPluginLoader';
import {
  listBundledPluginManifestIds,
  listStagedBundledPluginActivationCandidates,
} from '../../../../electron-main/plugins/loader/pluginRuntimeBootstrap';
import {
  readBackendDirectPluginDirsFromEnv,
  readDirectPluginDirsFromEnv,
} from '../../../../electron-main/plugins/loader/pluginLayout';
import {
  hasPendingPluginDataCleanup,
  hasPluginUserData,
  markInterruptedPluginDataCleanups,
} from '../../../../features/plugins/infrastructure/cleanup/pluginDataCleanup';
import { resolvePluginCleanupDescriptor } from '../pluginDataRoot';
import {
  getDocumentTypeBackendHook,
  listDocumentTypeBackendHooks,
  type DocumentTypeBackendHookLookupOptions,
} from '@plugin/backend/documentTypeBackendHook';
import {
  clearBackendPluginIpcHandlersForPlugin,
  registerBackendPluginIpcHandler,
  type BackendPluginIpcHandler,
} from '@plugin/backend/pluginIpcRuntime';
export type BuiltinBackendPluginRegistrationPhase = 'empty' | 'platform-only' | 'complete';

let registrationPhase: BuiltinBackendPluginRegistrationPhase = 'empty';
export { getRegisteredBackendPluginDirectory } from '../registeredPluginDirectories';

function registerBackendPluginIfMissing(
  contribution: PluginBackendContribution,
  options: { readonly allowPluginCli?: boolean; readonly trustedProductTools?: readonly PluginCoreAgentTool[] } = {}
): void {
  if (!backendPluginRegistry.has(contribution.meta.id)) {
    backendPluginRegistry.register(contribution, {
      allowPluginCli: options.allowPluginCli === true,
      allowMultipartUpload: options.allowPluginCli === true,
      trustedProductTools: options.trustedProductTools,
    });
  }
}

export function resetBackendPluginRegistrationForRuntimeChange(): void {
  backendPluginRegistry.clear();
  diskPluginDirsById.clear();
  registrationPhase = 'empty';
}

function formatPluginIds(pluginIds: readonly PluginId[]): string {
  return pluginIds.join(', ');
}

function registerDiskBackendPlugins(options: {
  readonly applicationVersion: string;
  readonly directPluginDirs?: readonly string[];
  readonly trustedDirectPluginDirs?: readonly string[];
  readonly trustedBundledPluginIds?: ReadonlySet<PluginId>;
  readonly withheld: ReadonlySet<PluginId>;
  readonly onActiveRollback?: (params: {
    readonly pluginId: PluginId;
    readonly failedVersion: string;
    readonly toVersion: string;
  }) => void;
}): void {
  const loaded = loadBackendPluginsFromDisk({
    pluginRoot: process.env.LINNYA_PLUGIN_ROOT,
    directPluginDirs: options.directPluginDirs ?? readDirectPluginDirsFromEnv(),
    appVersion: options.applicationVersion,
    excludedActiveIds: options.withheld,
    onActiveRollback: options.onActiveRollback,
  });

  const trustedDirectPluginDirs = new Set(
    (options.trustedDirectPluginDirs ?? []).map(pluginDir => path.resolve(pluginDir))
  );
  const identity = readInstalledDistributionIdentity();
  const trustedCatalogKeys = identity ? resolveTrustedPluginCatalogKeys({ identity, env: process.env }) : null;
  for (const item of loaded) {
    const manifest = item.manifest;
    if (options.withheld.has(manifest.id)) continue;
    if (manifest.applicationSurfaceSlot || requestsKnowledgeResources(manifest)) {
      // 旧版迁移回滚只保留安装事实。旧 artifact 如果不能取得当前装配授权，
      // 不登记其工具、页面及资源，避免执行旧版 activate 后才拒绝并阻断整个 App。
      try {
        if (!isTrustedBackendAssembly(item.pluginDir, manifest)) {
          throw new Error('当前装配未授予该插件受管资源访问');
        }
      } catch (error) {
        if (manifest.required) throw error;
        pluginDiagnostics.record({
          level: 'error', pluginId: manifest.id, capability: 'runtimeEffect',
          message: `${manifest.version} 未加载：${error instanceof Error ? error.message : String(error)}`,
        });
        continue;
      }
    }
    // 中文说明：高信任能力跟装配来源走，不跟某个插件 ID 走。开发者明确传入的
    // Backend direct dir，以及当前发行版随包清单中的插件，才允许贡献 Plugin CLI。
    // 不随包的官方插件经验签 catalog 安装，回执复核通过时与随包插件同等授予。
    const allowPluginCli =
      trustedDirectPluginDirs.has(path.resolve(item.pluginDir)) ||
      options.trustedBundledPluginIds?.has(item.contribution.meta.id) === true ||
      (trustedCatalogKeys !== null && matchesCatalogInstall({
        pluginId: item.contribution.meta.id,
        version: item.contribution.meta.version,
        pluginDir: item.pluginDir,
        sourceKind: 'active',
      }, trustedCatalogKeys));
    const trustedProductTools = getProductPluginTools(manifest.id).length && isTrustedBackendAssembly(item.pluginDir, manifest)
      ? admitProductPluginTools(manifest.id, manifest.version, manifest.coreAgentTools) : undefined;
    try {
      registerBackendPluginIfMissing(item.contribution, { allowPluginCli, trustedProductTools });
    } catch (error) {
      // 重名已经在注册表留有双方身份的诊断；可选插件退出本轮，原定义和其余插件继续装配。
      if (error instanceof AgentIdConflictError && !manifest.required) continue;
      throw error;
    }
    diskPluginDirsById.set(item.contribution.meta.id, item.pluginDir);
  }
}

function syncPluginSkillSourceRoots(enabledIds: ReadonlySet<PluginId> | null): void {
  const resolvedEnabledIds = enabledIds ?? getRuntimeEnabledPluginIds();
  const skillSourceRoots = buildPluginSkillSourceRootsForRuntime({
    enabledIds: resolvedEnabledIds,
    contributionRoots: backendPluginRegistry.getSkillResourceRootRegistrations(resolvedEnabledIds),
    pluginDirsById: diskPluginDirsById,
  });
  for (const registration of backendPluginRegistry.getAgentDefinitionRegistrations(
    resolvedEnabledIds
  )) {
    validatePluginAgentRequiredSkills({
      pluginId: registration.pluginId,
      definitions: registration.definitions,
      skillSourceRoots,
    });
  }
  replacePluginSkillSourceRoots(skillSourceRoots);
  invalidateSkillCache();
}

export function buildPluginSkillSourceRootsForRuntime(options: {
  readonly enabledIds: ReadonlySet<PluginId>;
  readonly contributionRoots?: readonly BackendPluginSkillResourceRootRegistration[];
  readonly pluginDirsById: ReadonlyMap<PluginId, string>;
}) {
  return [
    ...Array.from(options.pluginDirsById.entries())
      .filter(([pluginId]) => options.enabledIds.has(pluginId))
      .map(([pluginId, pluginDir]) => ({
        pluginId,
        root: path.join(pluginDir, 'resources', 'skills'),
      })),
    ...(options.contributionRoots ?? [])
      .filter(({ pluginId }) => options.enabledIds.has(pluginId))
      .map(({ pluginId, root }) => ({ pluginId, root })),
  ];
}

function assertBuiltinBackendPluginRegistrationComplete(hasPluginSource: boolean): void {
  if (registrationPhase === 'complete') return;
  throw new Error(
    '[plugin-registry] 后端插件注册尚未完成' +
      ` phase=${registrationPhase}` +
      ` hasPluginSource=${hasPluginSource}`
  );
}

export function getBuiltinBackendPluginRegistrationPhase(): BuiltinBackendPluginRegistrationPhase {
  return registrationPhase;
}

export function ensureBuiltinBackendPluginsRegistered(
  options: {
    readonly applicationVersion?: string;
    readonly requireComplete?: boolean;
    readonly withheld?: ReadonlySet<PluginId>;
    readonly onActiveRollback?: (params: {
      readonly pluginId: PluginId;
      readonly failedVersion: string;
      readonly toVersion: string;
    }) => void;
  } = {}
): void {
  if (registrationPhase === 'complete') return;
  ensurePluginSkillAvailabilityRegistered();
  const backendDirectPluginDirs = readBackendDirectPluginDirsFromEnv();
  const directPluginDirs = [
    ...new Set([...backendDirectPluginDirs, ...readDirectPluginDirsFromEnv()]),
  ];
  const hasPluginSource = !!process.env.LINNYA_PLUGIN_ROOT || directPluginDirs.length > 0;
  registerBackendPluginIfMissing(platformBackendPlugin);

  // 没有外部插件源是合法的纯 Core 运行面；Core 不维护“本应存在”的插件清单。
  if (!hasPluginSource) {
    registrationPhase = 'complete';
    return;
  }

  const applicationVersion = options.applicationVersion?.trim();
  if (!applicationVersion) {
    // 主进程启动壳可能先枚举平台 meta；真正加载外部代码必须等应用版本冻结后再做兼容校验。
    registrationPhase = 'platform-only';
    if (options.requireComplete) {
      assertBuiltinBackendPluginRegistrationComplete(hasPluginSource);
    }
    return;
  }

  const bundledPluginRoot =
    process.env.LINNYA_RESOLVED_BUNDLED_PLUGIN_ROOT ?? process.env.LINNYA_BUNDLED_PLUGIN_ROOT;
  const trustedBundledPluginIds = new Set<PluginId>(
    bundledPluginRoot ? listBundledPluginManifestIds(bundledPluginRoot) : []
  );
  registerDiskBackendPlugins({
    applicationVersion,
    directPluginDirs,
    trustedDirectPluginDirs: backendDirectPluginDirs,
    trustedBundledPluginIds,
    withheld: options.withheld ?? listRuntimePendingPluginUpgrades(),
    onActiveRollback: options.onActiveRollback,
  });
  registrationPhase = 'complete';
}

function readInstalledPluginIds(
  db: Database.Database,
  metas: readonly PluginMeta[] = backendPluginRegistry.listMeta()
): ReadonlySet<PluginId> {
  const stateService = new PluginStateService(db);
  const installedIds = new Set<PluginId>();
  for (const meta of metas) {
    const record = stateService.getInstalledRecord(meta.id);
    if (record?.installed) {
      installedIds.add(meta.id);
    }
  }
  return installedIds;
}

function applyRegisteredPluginSchemas(
  db: Database.Database,
  installedIds: ReadonlySet<PluginId>
): void {
  const providers = backendPluginRegistry.getSchemaProviders(installedIds);
  if (providers.length === 0) {
    console.log('[PluginLifecycleBootstrap] No plugin schema providers to apply.');
    return;
  }

  console.log(
    `[PluginLifecycleBootstrap] Applying ${providers.length} plugin schema provider(s)...`
  );
  const transaction = createWorkspaceWriteTransaction(db, () => {
    for (const provider of providers) {
      console.log(
        `[PluginLifecycleBootstrap] Applying schema from plugin provider: ${provider.name}`
      );
      for (const ddl of provider.getSchema()) {
        try {
          db.exec(ddl);
        } catch (error) {
          console.error(
            `[PluginLifecycleBootstrap] Failed to execute DDL from ${provider.name}:`,
            error
          );
          console.error(`[PluginLifecycleBootstrap] DDL statement:\n${ddl}`);
          throw error;
        }
      }
    }
  });
  transaction();
}

function runRegisteredPluginLifecycle(
  db: Database.Database,
  installedIds: ReadonlySet<PluginId>,
  applicationVersion: string
): void {
  const plans = backendPluginRegistry.getLifecyclePlans(installedIds);
  console.log(
    `[PluginLifecycleBootstrap] Installed plugin ids: ${formatPluginIds(Array.from(installedIds)) || '(none)'}.`
  );
  console.log(
    `[PluginLifecycleBootstrap] Lifecycle plans: ${plans.map(plan => `${plan.pluginId}@${plan.targetVersion}/schema${latestMigrationVersion(plan.migrations)}`).join(', ') || '(none)'}.`
  );
  if (plans.length === 0) {
    console.log('[PluginLifecycleBootstrap] No plugin lifecycle plans to apply.');
    return;
  }

  const runner = new PluginUpgradeRunner(db, {
    appVersion: applicationVersion,
    recordDiagnostic: diagnostic => {
      pluginDiagnostics.record(diagnostic);
    },
  });
  for (const plan of plans) {
    console.log(
      `[PluginLifecycleBootstrap] Running ${plan.pluginId} plugin lifecycle plan ` +
        `(target=${plan.targetVersion}, migrations=[${plan.migrations.map(migration => migration.version).join(',')}], ` +
        `ownedTables=${plan.ownedTables.length}).`
    );
    const result = runner.run(plan);
    if (result.status === 'upgraded') {
      console.log(
        `[PluginLifecycleBootstrap] Applied ${plan.pluginId} plugin lifecycle ${result.fromVersion} -> ${result.toVersion}; schema v${result.migrationResult.toVersion}.`
      );
      continue;
    }
    if (result.status === 'skipped') {
      console.log(
        `[PluginLifecycleBootstrap] ${plan.pluginId} plugin lifecycle skipped: ${result.reason}.`
      );
    } else if (result.status === 'incompatible') {
      console.warn(
        `[PluginLifecycleBootstrap] ${plan.pluginId} plugin lifecycle incompatible: ${result.reason}.`
      );
    } else {
      console.error(
        `[PluginLifecycleBootstrap] ${plan.pluginId} plugin lifecycle failed: ${result.error}.`
      );
    }
  }
}

function latestMigrationVersion(migrations: readonly { readonly version: number }[]): number {
  return migrations.length === 0 ? 0 : (migrations[migrations.length - 1]?.version ?? 0);
}

function activateStagedBundledPluginVersions(
  db: Database.Database,
  applicationVersion: string,
  withheld: ReadonlySet<PluginId>
): void {
  const bundledPluginRoot =
    process.env.LINNYA_RESOLVED_BUNDLED_PLUGIN_ROOT ?? process.env.LINNYA_BUNDLED_PLUGIN_ROOT;
  const userPluginRoot = process.env.LINNYA_PLUGIN_ROOT;
  if (!bundledPluginRoot || !userPluginRoot) {
    return;
  }

  const stateService = new PluginStateService(db);
  const candidates = listStagedBundledPluginActivationCandidates({
    bundledPluginRoot,
    userPluginRoot,
    shouldRestoreOnDemandPlugin(pluginId) {
      if (process.env.LINNYA_PLUGIN_SEED_BUNDLED === '0' ||
        stateService.getInstalledRecord(pluginId)?.userRemoved ||
        hasPendingPluginDataCleanup(db, pluginId)) return false;
      const descriptor = resolvePluginCleanupDescriptor(pluginId);
      return Boolean(descriptor && hasPluginUserData({
        db, dataRoot: descriptor.dataRoot, dataStorage: descriptor.manifest.dataStorage,
      }));
    },
    onStageFailure: (pluginId, error) => pluginDiagnostics.record({
      level: 'error', pluginId, capability: 'migration',
      message: `按需插件自动安装准备失败: ${error instanceof Error ? error.message : String(error)}`,
    }),
    onArtifactConflict: (pluginId, error) => pluginDiagnostics.record({
      level: 'warn', pluginId, capability: 'migration',
      message: `随包插件与本机同版本目录内容不一致，未切换 active 指针: ${error.message}`,
    }),
  });
  if (candidates.length === 0) {
    return;
  }

  stateService.ensureBuiltinInstalled([platformBackendPlugin.meta]);
  let activatedAny = false;
  for (const candidate of candidates) {
    if (withheld.has(candidate.pluginId)) continue;
    const previousRecord = stateService.getInstalledRecord(candidate.pluginId);
    const wasEnabled = new Set(stateService.getEnabledIds()).has(candidate.pluginId);
    const loaded = loadBackendPluginsFromDisk({
      directPluginDirs: [candidate.pluginDir],
      appVersion: applicationVersion,
      // 随包新版必须先证明完整后端可加载，首次使用时才发现坏版本已经无法撤回迁移。
      loadFullBackendForMigration: true,
    });
    const contribution = loaded.find(
      item => item.contribution.meta.id === candidate.pluginId
    )?.contribution;
    if (!contribution) {
      pluginDiagnostics.record({
        level: 'error',
        pluginId: candidate.pluginId,
        capability: 'migration',
        message: `随包插件 ${candidate.pluginId}@${candidate.version} backend 加载失败，未切换 active 指针`,
      });
      continue;
    }

    const activation = {
      db, userPluginRoot, pluginId: contribution.meta.id, version: contribution.meta.version,
    };
    try {
      const migrated = createWorkspaceWriteTransaction(db, () => {
        // 安装、启用、迁移及激活账本同一提交。不能先用新版 meta 改写 installed.version，
        // 否则迁移失败后只能靠加载旧代码碰巧把版本写回来。
        stateService.ensureKnownPluginRegistered(contribution.meta);
        const knownMetas = [platformBackendPlugin.meta, contribution.meta];
        stateService.setInstalled(contribution.meta.id, true, knownMetas);
        if (previousRecord?.installed && !wasEnabled) {
          stateService.setEnabled(contribution.meta.id, false, knownMetas);
        }
        const result = migratePluginVersionForActivation({
          ...activation,
          appVersion: applicationVersion,
          upgradePlan: {
            pluginId: contribution.meta.id,
            targetVersion: contribution.meta.version,
            compatMin: contribution.meta.compatMin,
            ownedTables: contribution.ownedTables ?? [],
            migrations: contribution.pluginMigrations ?? [],
          },
          recordDiagnostic: diagnostic => pluginDiagnostics.record(diagnostic),
        });
        if (result.status === 'failed') throw new Error(result.error);
        return result;
      })();
      const result = activateMigratedPluginVersion(activation, migrated);
      if (result.status === 'failed') throw new Error(result.error);
      activatedAny = true;
      console.log(
        `[PluginLifecycleBootstrap] Activated staged bundled plugin ${result.pluginId}@${result.version}.`
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      pluginDiagnostics.record({
        level: 'error',
        pluginId: candidate.pluginId,
        capability: 'migration',
        message: `随包插件 ${candidate.pluginId}@${candidate.version} 激活失败: ${message}`,
      });
    }
  }
  if (activatedAny) {
    // 中文说明：随包升级会在启动期切换 active.json。若 registry 之前已经因
    // 工具/agent/IPC 枚举加载过旧 active 插件，必须丢弃旧 contribution，
    // 否则后续 IPC 会继续调用旧版本 handler。
    resetBackendPluginRegistrationForRuntimeChange();
  }
}

export function bootstrapBuiltinPluginLifecycle(
  db: Database.Database,
  applicationVersion: string
): void {
  // 先续做已提交的激活，再选择本次启动的更新；不能让较新的随包版本跳过未收尾的上一笔安装。
  const userPluginRoot = process.env.LINNYA_PLUGIN_ROOT;
  let withheld = new Set<PluginId>();
  if (userPluginRoot) {
    // 卸载的 SQLite 意图已提交但文件尚未收尾时，必须先清除残留版本，不能让 loader 装回。
    if (reconcileCommittedPluginUninstalls({
      db,
      userPluginRoot,
      recordFailure: (pluginId, message) => pluginDiagnostics.record({
        level: 'error', pluginId, capability: null, message: `插件卸载启动收尾失败: ${message}`,
      }),
    })) resetBackendPluginRegistrationForRuntimeChange();
    const resumed = activatePendingRemoteUpgrades(db, userPluginRoot, applicationVersion);
    withheld = resumed.withheld;
    if (resumed.attempted) resetBackendPluginRegistrationForRuntimeChange();
    reconcilePluginActiveVersions({
      db,
      userPluginRoot,
      recordDiagnostic: diagnostic =>
        pluginDiagnostics.record({
          level: diagnostic.level,
          pluginId: diagnostic.pluginId,
          capability: 'migration',
          message: diagnostic.message,
        }),
    });
  }
  // 随包 seed 只复制版本目录；写 active.json 前必须先通过迁移。
  activateStagedBundledPluginVersions(db, applicationVersion, withheld);
  ensureBuiltinBackendPluginsRegistered({
    applicationVersion,
    requireComplete: true,
    withheld,
    onActiveRollback: ({ pluginId, toVersion }) => {
      new PluginActiveVersionService(db).markActive({
        pluginId,
        activeVersion: toVersion,
        previousVersion: null,
      });
    },
  });
  const stateService = new PluginStateService(db);
  const metas = backendPluginRegistry.listMeta();

  // 中文说明：核心迁移完成后才登记内置插件；此时 installed_plugins/plugin_migrations 已存在。
  stateService.ensureBuiltinInstalled(metas.filter(meta => meta.builtin));
  // 启动只恢复可见状态；用户重试时再用当前可信声明续清，不让删文件阻塞启动。
  markInterruptedPluginDataCleanups(db);
  const installedIds = readInstalledPluginIds(db, metas);
  applyRegisteredPluginSchemas(db, installedIds);
  runRegisteredPluginLifecycle(db, installedIds, applicationVersion);
}

export function listRegisteredBackendPluginMetas() {
  ensureBuiltinBackendPluginsRegistered();
  return backendPluginRegistry.listMeta();
}

export function getRegisteredToolClasses(enabledIds?: ReadonlySet<PluginId> | null) {
  ensureBuiltinBackendPluginsRegistered({ requireComplete: true });
  return backendPluginRegistry.getToolClasses(resolveEnabledIds(enabledIds));
}

export function getRegisteredHostOnlyToolNames(enabledIds?: ReadonlySet<PluginId> | null) {
  ensureBuiltinBackendPluginsRegistered({ requireComplete: true });
  return backendPluginRegistry.getHostOnlyToolNames(resolveEnabledIds(enabledIds));
}

export function getRegisteredToolContextDecorators(enabledIds?: ReadonlySet<PluginId> | null) {
  ensureBuiltinBackendPluginsRegistered({ requireComplete: true });
  const enabled = resolveEnabledIds(enabledIds);
  const toolNames = backendPluginRegistry.getProductTools(enabled).filter(tool => tool.citationFormat).map(tool => tool.name);
  return [
    ...backendPluginRegistry.getToolContextDecorators(enabled),
    { toolNames, decorate: decorateCitationSequenceToolContext },
    { toolNames, decorate: decorateCitationRefAllocatorToolContext },
  ];
}

export function getRegisteredToolContextBindingMigrators(
  enabledIds?: ReadonlySet<PluginId> | null
) {
  ensureBuiltinBackendPluginsRegistered({ requireComplete: true });
  return registeredContributions.getRegisteredToolContextBindingMigrators(enabledIds);
}

export function getRegisteredAgentFenceDescriptors(enabledIds?: ReadonlySet<PluginId> | null) {
  ensureBuiltinBackendPluginsRegistered({ requireComplete: true });
  return registeredContributions.getRegisteredAgentFenceDescriptors(enabledIds);
}

export function getBackendPluginRegistryRevision(): number {
  ensureBuiltinBackendPluginsRegistered({ requireComplete: true });
  return registeredContributions.getBackendPluginRegistryRevision();
}

export function registerRegisteredBackendPluginIpcHandlers(serviceManager: unknown): void {
  ensureBuiltinBackendPluginsRegistered({ requireComplete: true });
  const clearedPluginIds = new Set<string>();
  for (const registration of backendPluginRegistry.getIpcRegistrations(resolveEnabledIds())) {
    const declaredChannels = new Set(registration.channels);
    const registeredChannels = new Set<string>();
    if (!clearedPluginIds.has(registration.pluginId)) {
      clearBackendPluginIpcHandlersForPlugin(registration.pluginId);
      clearedPluginIds.add(registration.pluginId);
    }
    registration.register(
      serviceManager,
      (pluginId: string, channel: string, handler: BackendPluginIpcHandler) => {
        if (pluginId !== registration.pluginId) {
          throw new Error(
            `[plugin-registry] IPC contribution pluginId 不一致: expected=${registration.pluginId}, actual=${pluginId}`
          );
        }
        registeredChannels.add(channel);
        registerBackendPluginIpcHandler(pluginId, channel, handler);
      }
    );

    if (registration.source === 'legacy') {
      continue;
    }

    const undeclared = Array.from(registeredChannels).filter(
      channel => !declaredChannels.has(channel)
    );
    const missing = Array.from(declaredChannels).filter(
      channel => !registeredChannels.has(channel)
    );
    if (undeclared.length > 0 || missing.length > 0) {
      throw new Error(
        `[plugin-registry] IPC contribution 声明与注册不一致: ${registration.pluginId}` +
          ` undeclared=[${undeclared.join(',')}] missing=[${missing.join(',')}]`
      );
    }
  }
}

export function syncRegisteredBackendPluginSandboxProfiles(
  enabledIds?: ReadonlySet<PluginId> | null
): void {
  ensureBuiltinBackendPluginsRegistered({ requireComplete: true });
  syncBackendPluginSandboxProfiles(
    backendPluginRegistry.getSandboxProfileRegistrations(resolveEnabledIds(enabledIds))
  );
}

export async function syncRegisteredBackendPluginRuntimeResources(
  enabledIds?: ReadonlySet<PluginId> | null
): Promise<void> {
  ensureBuiltinBackendPluginsRegistered({ requireComplete: true });
  const resolvedEnabledIds = resolveEnabledIds(enabledIds);
  syncPluginSkillSourceRoots(resolvedEnabledIds);
  const runtimeEffectRegistrations =
    backendPluginRegistry.getRuntimeEffectRegistrations(resolvedEnabledIds);
  const pluginCliRegistrations =
    backendPluginRegistry.getPluginCliRegistrations(resolvedEnabledIds);
  // 先关闭旧实例接单/发布，再取消 CLI；资源必须保留到 CLI 真正收口之后。
  beginStaleBackendPluginRuntimeEffects(runtimeEffectRegistrations);
  await deactivateStaleBackendPluginClis(pluginCliRegistrations);
  await deactivateStaleBackendPluginRuntimeEffects(runtimeEffectRegistrations);
  syncBackendPluginSandboxProfiles(
    backendPluginRegistry.getSandboxProfileRegistrations(resolvedEnabledIds)
  );
  await syncBackendPluginHiddenWorkers(
    backendPluginRegistry.getHiddenWorkerRegistrations(resolvedEnabledIds)
  );
  await activateDesiredBackendPluginRuntimeEffects(runtimeEffectRegistrations);
  activateDesiredBackendPluginClis(pluginCliRegistrations);
}

/**
 * 卸载删除目录和表之前，先把这个插件的运行资源收口，顺序与停用相同：停接单 → 等在途 CLI 收口 →
 * 停运行效果 → 撤 hiddenWorker。在途 CLI 和 worker 可能还在读写插件目录与表，先删会让它们撞上
 * 缺文件、no such table，Windows 上还会因文件占用删不干净。
 * 卸载尚未提交，数据库里它仍是启用状态，所以按“去掉它之后的启用集合”同步，其他插件保持原样。
 */
export async function drainBackendPluginRuntimeForRemoval(pluginId: PluginId): Promise<void> {
  const remaining = new Set([...getRuntimeEnabledPluginIds()].filter(id => id !== pluginId));
  await syncRegisteredBackendPluginRuntimeResources(remaining);
}

export function getRegisteredBackendPluginCli(
  pluginId: PluginId
): import('../registry').BackendPluginCliRegistration | undefined {
  ensureBuiltinBackendPluginsRegistered({ requireComplete: true });
  return backendPluginRegistry
    .getPluginCliRegistrations(resolveEnabledIds())
    .find(registration => registration.pluginId === pluginId);
}

export function listRegisteredBackendPluginClis(): readonly import('../registry').BackendPluginCliRegistration[] {
  ensureBuiltinBackendPluginsRegistered({ requireComplete: true });
  return backendPluginRegistry.getPluginCliRegistrations(resolveEnabledIds());
}

/** 只供受管 launcher 清理旧版本精确文件名；不代表当前 enabled 状态。 */
export function listAllBackendPluginCliIdsForLauncherCleanup(): readonly PluginId[] {
  ensureBuiltinBackendPluginsRegistered({ requireComplete: true });
  return backendPluginRegistry
    .getPluginCliRegistrations(null)
    .map(registration => registration.pluginId);
}

export function getRegisteredBackendPluginIpcChannels(
  pluginId: PluginId,
  enabledIds?: ReadonlySet<PluginId> | null
) {
  ensureBuiltinBackendPluginsRegistered({ requireComplete: true });
  return backendPluginRegistry.getIpcChannelsForPlugin(pluginId, resolveEnabledIds(enabledIds));
}

export function getRegisteredBackendPluginUploadChannel(pluginId: PluginId): string | undefined {
  ensureBuiltinBackendPluginsRegistered({ requireComplete: true });
  return backendPluginRegistry.getMultipartUploadChannel(pluginId, resolveEnabledIds());
}

export function listRegisteredBackendPluginUploadPlugins(): readonly PluginId[] {
  ensureBuiltinBackendPluginsRegistered({ requireComplete: true });
  return backendPluginRegistry.listMultipartUploadChannels(resolveEnabledIds());
}

export function getRegisteredBackendPluginRendererPushChannels(
  pluginId: PluginId,
  enabledIds?: ReadonlySet<PluginId> | null
) {
  ensureBuiltinBackendPluginsRegistered({ requireComplete: true });
  return registeredContributions.getRegisteredBackendPluginRendererPushChannels(
    pluginId,
    enabledIds
  );
}

export function getRegisteredAgentDefinitions(enabledIds?: ReadonlySet<PluginId>) {
  ensureBuiltinBackendPluginsRegistered({ requireComplete: true });
  return registeredContributions.readEnabledAgentDefinitions(enabledIds);
}

/** 恢复只读取已启用 artifact 的版本身份，不把 migration 或插件内部实现交给 Flow。 */
export function getRegisteredBackendPluginVersions(): ReadonlyArray<{
  id: string;
  version: string;
}> {
  ensureBuiltinBackendPluginsRegistered({ requireComplete: true });
  return backendPluginRegistry
    .getLifecyclePlans(resolveEnabledIds())
    .map(plan => ({ id: plan.pluginId, version: plan.targetVersion }));
}

/**
 * 读取所有已注册插件贡献的 AgentDefinition，不读取 runtime enabled 状态。
 *
 * 中文说明：这个入口只服务静态目录、配置校验和测试夹具。真实运行期解析
 * 必须使用 `getRegisteredAgentDefinitions()`，由平台统一读取 SQLite enabled 状态。
 */
export function getAllRegisteredAgentDefinitionsForStaticCatalog() {
  ensureBuiltinBackendPluginsRegistered({ requireComplete: true });
  return backendPluginRegistry.getAgentDefinitions(null);
}

export function getRegisteredSubagentTypes(enabledIds?: ReadonlySet<PluginId> | null) {
  ensureBuiltinBackendPluginsRegistered({ requireComplete: true });
  return registeredContributions.getRegisteredSubagentTypes(enabledIds);
}

export function getRegisteredDocumentTypeBackendHook(
  docType: string,
  options?: DocumentTypeBackendHookLookupOptions
) {
  ensureBuiltinBackendPluginsRegistered({ requireComplete: true });
  return getDocumentTypeBackendHook(docType, options);
}

export function listRegisteredDocumentTypeBackendHooks(
  options?: DocumentTypeBackendHookLookupOptions
) {
  ensureBuiltinBackendPluginsRegistered({ requireComplete: true });
  return listDocumentTypeBackendHooks(options);
}

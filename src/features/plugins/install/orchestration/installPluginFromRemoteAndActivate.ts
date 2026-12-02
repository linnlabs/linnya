import { createWorkspaceWriteTransaction } from '../../../../infra/sqlite/workspaceWriteTransaction';
import fs from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';
import {
  compareDottedVersions,
  parsePluginManifest,
  pluginMetaFromManifest,
  type PluginId,
  type PluginMeta,
  type PluginOperationErrorCode,
  type PluginRemoteInstallResult,
} from '@app/schemas';

import type { PluginUpgradeDiagnostic, PluginUpgradePlan } from '../../infrastructure/sqlite/plugin-upgrade.runner';
import { PluginActiveVersionService } from '../../infrastructure/sqlite/plugin-active-version.service';
import { PluginMigrationRunner } from '../../infrastructure/sqlite/plugin-migration.runner';
import { PluginStateService } from '../../infrastructure/sqlite/plugin-state.service';
import { clearPluginUserRemovedMarker } from '../functions/pluginRemovalMarker';
import { activateMigratedPluginVersion, migratePluginVersionForActivation } from './activatePluginVersionWithMigrations';
import { installPluginUpdateFromRemote } from './installPluginUpdate';
import { toPluginOperationError } from '../definitions/pluginOperationError';
import type { InstallPluginUpdateOptions, RemotePluginReleaseSource, RemotePluginRuntimeInstaller } from '../definitions/pluginInstall';

export interface PluginUpgradePlanResolveInput {
  readonly pluginId: PluginId;
  readonly version: string;
  readonly pluginDir: string;
  readonly appVersion: string;
}

export type PluginUpgradePlanResolver = (input: PluginUpgradePlanResolveInput) => PluginUpgradePlan;

export interface InstallPluginFromRemoteAndActivateOptions {
  readonly db: Database.Database;
  readonly userPluginRoot: string;
  readonly pluginId: PluginId;
  /** 与 releaseSource 二选一；未签名 latest.json 只用于开发与 R2 smoke。 */
  readonly latestManifestUrl?: string;
  readonly releaseSource?: RemotePluginReleaseSource;
  readonly installRuntimes?: RemotePluginRuntimeInstaller;
  /**
   * 仅与官方已验签 catalog 来源一起开启：catalog 列出的插件即使本机从未登记（不随包、首次安装）也可安装，
   * 登记信息取自下载并通过校验的版本目录内 plugin.json，而不是 catalog 展示字段。
   */
  readonly allowCatalogListedPlugins?: boolean;
  readonly appVersion: string;
  readonly rendererUiVersion: string;
  /** 实际登记的旧后端，可能早于磁盘 active 版本。 */
  readonly readRegisteredBackendVersion?: () => string | undefined;
  readonly knownPlugins: readonly PluginMeta[];
  readonly resolveUpgradePlan: PluginUpgradePlanResolver;
  readonly fetch?: typeof fetch;
  readonly signal?: InstallPluginUpdateOptions['signal'];
  readonly onProgress?: InstallPluginUpdateOptions['onProgress'];
  readonly recordDiagnostic?: (diagnostic: PluginUpgradeDiagnostic) => void;
}

function resolvePluginVersionDir(userPluginRoot: string, pluginId: PluginId, version: string): string {
  const rootDir = path.resolve(userPluginRoot);
  const versionDir = path.resolve(rootDir, pluginId, version);
  const relative = path.relative(rootDir, versionDir);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error(`插件版本目录不能指向插件根目录外: ${pluginId}@${version}`);
  }
  return versionDir;
}

function toSkippedCurrentResult(
  options: InstallPluginFromRemoteAndActivateOptions,
  version: string,
  detail?: string,
): PluginRemoteInstallResult {
  return {
    status: 'skipped',
    pluginId: options.pluginId,
    version,
    reason: 'current',
    ...(detail ? { detail } : {}),
  };
}

/** 从已落盘、已校验的版本目录读取登记信息；远程安装的插件不是随包内置插件。 */
function readInstalledVersionMeta(userPluginRoot: string, pluginId: PluginId, version: string): PluginMeta {
  const versionDir = resolvePluginVersionDir(userPluginRoot, pluginId, version);
  const manifest = parsePluginManifest(JSON.parse(fs.readFileSync(path.join(versionDir, 'plugin.json'), 'utf8')) as unknown);
  if (manifest.id !== pluginId || manifest.version !== version) {
    throw new Error(`版本目录内 plugin.json 与安装目标不一致: ${manifest.id}@${manifest.version}`);
  }
  return pluginMetaFromManifest(manifest, { builtin: false });
}

function toFailedResult(
  pluginId: PluginId,
  version: string | null,
  error: string,
  errorCode: PluginOperationErrorCode = 'unknown',
): PluginRemoteInstallResult {
  return {
    status: 'failed',
    pluginId,
    version,
    error,
    errorCode,
  };
}

export async function installPluginFromRemoteAndActivate(
  options: InstallPluginFromRemoteAndActivateOptions,
): Promise<PluginRemoteInstallResult> {
  const stateService = new PluginStateService(options.db);
  const knownPlugin = options.knownPlugins.find((plugin) => plugin.id === options.pluginId);
  let previousRecord = stateService.getInstalledRecord(options.pluginId);
  const activationState = new PluginActiveVersionService(options.db);
  const pending = activationState.listPendingUpgrades().find(row => row.pluginId === options.pluginId);
  if (pending) return { status: 'awaiting-restart', ...pending, restartRequired: true };
  const wasEnabled = new Set(stateService.getEnabledIds()).has(options.pluginId);

  if (!previousRecord && knownPlugin) {
    // 中文说明：老用户库可能是在某个插件进入 known meta 之前创建的。
    // 远程安装仍必须只允许 known plugin，但 known 插件缺 DB catalog 行时应先补登记，
    // 否则会把可安装官方插件误报成“未知插件”。
    stateService.ensureKnownPluginRegistered(knownPlugin);
    previousRecord = stateService.getInstalledRecord(options.pluginId);
  }

  if (!previousRecord && !options.allowCatalogListedPlugins) {
    return toFailedResult(options.pluginId, null, `未知插件，不能远程安装: ${options.pluginId}`);
  }

  const installResult = await installPluginUpdateFromRemote({
    pluginId: options.pluginId,
    latestManifestUrl: options.latestManifestUrl,
    releaseSource: options.releaseSource,
    installRuntimes: options.installRuntimes,
    userPluginRoot: options.userPluginRoot,
    appVersion: options.appVersion,
    rendererUiVersion: options.rendererUiVersion,
    fetch: options.fetch,
    signal: options.signal,
    onProgress: options.onProgress,
  });

  if (installResult.status === 'failed') {
    return installResult;
  }
  if (installResult.status === 'skipped' && installResult.reason === 'incompatible') {
    return {
      status: 'skipped',
      pluginId: installResult.pluginId,
      version: installResult.version,
      reason: 'incompatible',
      ...(installResult.detail ? { detail: installResult.detail } : {}),
    };
  }
  let knownPlugins = options.knownPlugins;
  if (!previousRecord) {
    // catalog 已列出且版本目录已通过完整校验，按其 plugin.json 补登记（未安装状态），后续与已登记插件同一路径。
    try {
      const meta = readInstalledVersionMeta(options.userPluginRoot, options.pluginId, installResult.version);
      stateService.ensureKnownPluginRegistered(meta);
      knownPlugins = [...options.knownPlugins, meta];
    } catch (error) {
      const operationError = toPluginOperationError(error, { pluginId: options.pluginId });
      return toFailedResult(options.pluginId, installResult.version, operationError.message, operationError.code);
    }
    previousRecord = stateService.getInstalledRecord(options.pluginId);
    if (!previousRecord) {
      return toFailedResult(options.pluginId, installResult.version, `插件登记失败: ${options.pluginId}`);
    }
  }

  if (installResult.status === 'skipped' && installResult.reason === 'current') {
    if (previousRecord.installed && !previousRecord.userRemoved) {
      return toSkippedCurrentResult(options, installResult.version, installResult.detail);
    }

    try {
      stateService.setInstalled(options.pluginId, true, knownPlugins);
      clearPluginUserRemovedMarker(options.userPluginRoot, options.pluginId);
      return {
        status: 'installed',
        pluginId: options.pluginId,
        version: installResult.version,
        previousVersion: previousRecord.version,
        restartRequired: true,
      };
    } catch (error) {
      const operationError = toPluginOperationError(error, { pluginId: options.pluginId });
      return toFailedResult(
        options.pluginId,
        installResult.version,
        operationError.message,
        operationError.code,
      );
    }
  }

  const versionToActivate = installResult.version;
  const pluginDir = resolvePluginVersionDir(options.userPluginRoot, options.pluginId, versionToActivate);
  const activation = {
    db: options.db, userPluginRoot: options.userPluginRoot, pluginId: options.pluginId, version: versionToActivate,
  };
  let upgradePlan: PluginUpgradePlan;
  try {
    upgradePlan = options.resolveUpgradePlan({
      pluginId: options.pluginId, version: versionToActivate, pluginDir, appVersion: options.appVersion,
    });
    const serving = options.readRegisteredBackendVersion?.();
    if (previousRecord.installed && serving) {
      const currentSchema = new PluginMigrationRunner(options.db).getCurrentVersion(options.pluginId);
      // 跨多版升级时每个 pending migration 都必须允许正在服务的实际版本。
      const requiresRestart = upgradePlan.migrations.some(migration => {
        if (migration.version <= currentSchema) return false;
        const comparison = migration.compatibleFromBackendVersion
          ? compareDottedVersions(serving, migration.compatibleFromBackendVersion) : null;
        return comparison !== 0 && comparison !== 1;
      });
      if (requiresRestart) {
        activationState.stageUpgrade(options.pluginId, versionToActivate);
        return { status: 'awaiting-restart', pluginId: options.pluginId, version: versionToActivate, restartRequired: true };
      }
    }
  } catch (error) {
    const failure = toPluginOperationError(error, { pluginId: options.pluginId });
    return toFailedResult(options.pluginId, versionToActivate, failure.message, failure.code);
  }
  // 与随包安装同一合同：安装状态、启用状态、迁移与 activating 账本一次提交。
  // 以前它们分开提交，写 active.json 失败后只把 installed 改回去，账本留着，下次启动对账会把插件“复活”。
  const commitInstallation = createWorkspaceWriteTransaction(options.db, () => {
    stateService.setInstalled(options.pluginId, true, knownPlugins);
    const result = migratePluginVersionForActivation({
      ...activation, appVersion: options.appVersion, upgradePlan, recordDiagnostic: options.recordDiagnostic,
    });
    if (result.status === 'failed') {
      throw toPluginOperationError(new Error(result.error), {
        pluginId: options.pluginId,
        fallbackCode: result.errorCode,
      });
    }
    if (previousRecord.installed && !wasEnabled) {
      stateService.setEnabled(options.pluginId, false, knownPlugins);
    }
    return result;
  });

  let migrated: ReturnType<typeof commitInstallation>;
  try {
    migrated = commitInstallation();
  } catch (error) {
    // SQLite 已回滚：安装、启用、卸载状态与 active 账本都还是旧态，卸载文件标记和 active 指针也没碰。
    const operationError = toPluginOperationError(error, { pluginId: options.pluginId });
    return toFailedResult(
      options.pluginId,
      versionToActivate,
      operationError.message,
      operationError.code,
    );
  }

  try {
    const result = activateMigratedPluginVersion(activation, migrated);
    if (result.status === 'failed') throw new Error(result.error);
    clearPluginUserRemovedMarker(options.userPluginRoot, options.pluginId);
  } catch (error) {
    // 提交后不能把已迁移的数据改回“未安装”：写指针失败留给启动对账按账本续做，卸载标记也由它在对齐后清掉。
    options.recordDiagnostic?.({
      level: 'error', pluginId: options.pluginId, capability: 'migration',
      message: `远程安装已提交，启动时续做激活: ${toPluginOperationError(error).message}`,
    });
  }
  return {
    status: 'installed',
    pluginId: options.pluginId,
    version: versionToActivate,
    previousVersion: migrated.previousVersion,
    restartRequired: true,
  };
}

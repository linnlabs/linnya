import path from 'node:path';
import type Database from 'better-sqlite3';
import { errorToString } from '@linnya/foundation';
import { parsePluginManifest } from '@app/schemas';
import { PluginActiveVersionService } from '../../../../features/plugins/infrastructure/sqlite/plugin-active-version.service';
import { PluginStateService } from '../../../../features/plugins/infrastructure/sqlite/plugin-state.service';
import { assertBundledPluginArtifactIntegrity } from '../../../../features/plugins/install/functions/readPluginArtifactIdentity';
import { activateMigratedPluginVersion, migratePluginVersionForActivation } from '../../../../features/plugins/install/orchestration/activatePluginVersionWithMigrations';
import { resolveTrustedPluginCatalogKeys } from '../../../../features/plugins/catalog/functions/resolvePluginCatalogSource';
import { readInstalledDistributionIdentity } from '../../../../shared/distribution-identity';
import { resolveDiskPluginUpgradePlan } from '../../../../electron-main/plugins/install/diskPluginUpgradePlan';
import { readJsonFile } from '../../../../electron-main/plugins/loader/pluginLayout';
import { matchesCatalogInstall } from '../pluginAssemblyTrust';
import { pluginDiagnostics } from '../diagnostics';

/** 只有工作区的新独占宿主在开放入口前消费暂存意图。旧进程持有的异步钩子此时已全部退出。 */
export function activatePendingRemoteUpgrades(db: Database.Database, userPluginRoot: string, appVersion: string) {
  const versions = new PluginActiveVersionService(db);
  const state = new PluginStateService(db);
  const pending = versions.listPendingUpgrades();
  const rootDir = path.resolve(userPluginRoot);
  for (const { pluginId, version } of pending) {
    try {
      const pluginDir = path.resolve(rootDir, pluginId, version);
      const relative = path.relative(rootDir, pluginDir);
      if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
        throw new Error(`待迁移版本目录越出插件根目录: ${pluginId}@${version}`);
      }
      const identity = readInstalledDistributionIdentity();
      if (!identity || !matchesCatalogInstall({ pluginId, version, pluginDir, sourceKind: 'active' },
        resolveTrustedPluginCatalogKeys({ identity, env: process.env }))) {
        throw new Error('待迁移的插件未通过当前 catalog 安装回执校验');
      }
      const manifest = parsePluginManifest(readJsonFile(path.join(pluginDir, 'plugin.json')));
      if (manifest.id !== pluginId || manifest.version !== version) {
        throw new Error(`待迁移版本目录 manifest 不匹配: expected=${pluginId}@${version}, actual=${manifest.id}@${manifest.version}`);
      }
      assertBundledPluginArtifactIntegrity(pluginDir, Object.values(manifest.entry).filter(entry => entry !== undefined));
      const upgradePlan = resolveDiskPluginUpgradePlan({ pluginId, version, pluginDir, appVersion });
      const activation = { db, userPluginRoot, pluginId, version };
      const migrated = migratePluginVersionForActivation({
        ...activation,
        appVersion,
        upgradePlan,
        recordDiagnostic: diagnostic => pluginDiagnostics.record(diagnostic),
      });
      if (migrated.status === 'failed') throw new Error(migrated.error);
      // 旧代码读不了新表，禁止 loader 在新版入口故障时单独回滚代码。
      const result = activateMigratedPluginVersion(activation, migrated, false);
      if (result.status === 'failed') throw new Error(result.error);
      versions.clearPendingUpgrade(pluginId);
    } catch (error) {
      // 事务未提交时旧版和旧数据仍然配套，释放入口供用户继续使用或重试。
      // 提交后发生指针错误则保留意图，阻止旧版登记，下一次启动续做。
      if (state.getInstalledRecord(pluginId)?.version !== version) versions.clearPendingUpgrade(pluginId);
      pluginDiagnostics.record({ pluginId, capability: 'migration', level: 'error',
        message: `重启迁移 ${version} 失败：${errorToString(error)}` });
    }
  }
  return { attempted: pending.length, withheld: new Set(versions.listPendingUpgrades().map(row => row.pluginId)) };
}

import fs from 'node:fs';
import path from 'node:path';
import { readPluginManifestSummary } from 'src/electron-main/plugins/loader/pluginLayout';
import { readPluginArtifactIdentity } from 'src/features/plugins/install/functions/readPluginArtifactIdentity';
import type { TrustedPluginCatalogKeys } from 'src/features/plugins/catalog/definitions/pluginCatalog';
import { verifyCatalogInstallReceipt } from 'src/features/plugins/catalog/functions/verifyCatalogInstallReceipt';
import { trustedPluginCatalogKeys } from 'src/features/plugins/catalog/registry/trustedPluginCatalogKeys';
import { createPluginCatalogStateStore } from 'src/features/plugins/catalog/infrastructure/pluginCatalogStateStore';

export interface PluginAssemblyTrustInput {
  readonly packaged: boolean;
  readonly workspaceRoot: string;
  readonly backendDirectDirs: readonly string[];
  readonly bundledPluginRoot: string | undefined;
  /** 默认使用内置插件 catalog 公钥；测试可注入临时 key。 */
  readonly trustedCatalogKeys?: TrustedPluginCatalogKeys;
}

export interface PluginAssemblySource {
  readonly pluginId: string;
  readonly version: string;
  readonly pluginDir?: string;
  readonly sourceKind?: 'direct' | 'official-source' | 'active';
}

function matchesBundledArtifact(entry: PluginAssemblySource, bundledRoot: string | undefined): boolean {
  if (!bundledRoot || !entry.pluginDir || entry.sourceKind !== 'active') return false;
  const bundledDirectory = path.join(bundledRoot, entry.pluginId);
  if (!fs.existsSync(bundledDirectory)) return false;
  const bundled = readPluginManifestSummary(bundledDirectory);
  if (bundled?.id !== entry.pluginId || bundled.version !== entry.version) return false;
  // 复用不可变 artifact 清单身份；这是与受准入随包产物等价，不是发布方签名验证。
  return readPluginArtifactIdentity(bundledDirectory) === readPluginArtifactIdentity(entry.pluginDir);
}

/** catalog-official：回执中的签名信封仍由受信 key 签发，且版本目录与安装时一致。 */
export function matchesCatalogInstall(entry: PluginAssemblySource, trustedKeys: TrustedPluginCatalogKeys): boolean {
  if (!entry.pluginDir || entry.sourceKind !== 'active') return false;
  // 版本目录为 <userPluginRoot>/<pluginId>/<version>；本机 catalog 状态与之同根。
  const userPluginRoot = path.dirname(path.dirname(path.resolve(entry.pluginDir)));
  return verifyCatalogInstallReceipt({
    pluginId: entry.pluginId,
    version: entry.version,
    pluginDirectory: entry.pluginDir,
    trustedKeys,
    laterRevocations: createPluginCatalogStateStore({ userPluginRoot }).readRevocations(),
  }).admitted;
}

export function isDevelopmentPluginDirectory(pluginDirectory: string, workspaceRoot: string): boolean {
  const pluginsRoot = path.resolve(workspaceRoot, 'packages', 'plugins');
  const relative = path.relative(pluginsRoot, pluginDirectory);
  return Boolean(relative) && !relative.startsWith('..') && !path.isAbsolute(relative);
}

export function isTrustedPluginAssembly(entry: PluginAssemblySource, input: PluginAssemblyTrustInput): boolean {
  if (!entry.pluginDir) return false;
  const pluginDirectory = path.resolve(entry.pluginDir);
  const developmentSource = !input.packaged && (
    (entry.sourceKind === 'official-source' && isDevelopmentPluginDirectory(pluginDirectory, input.workspaceRoot)) ||
    input.backendDirectDirs.some(directory => path.resolve(directory) === pluginDirectory)
  );
  return developmentSource
    || matchesBundledArtifact(entry, input.bundledPluginRoot)
    || matchesCatalogInstall(entry, input.trustedCatalogKeys ?? trustedPluginCatalogKeys);
}

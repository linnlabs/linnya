import path from 'node:path';
import { isDevelopmentPluginDirectory, isTrustedPluginAssembly } from './pluginAssemblyTrust';
import {
  readBackendDirectPluginDirsFromEnv,
  type PluginManifestSummary,
} from 'src/electron-main/plugins/loader/pluginLayout';
import { requireInstalledDistributionIdentity } from 'src/shared/distribution-identity';
import { resolveTrustedPluginCatalogKeys } from 'src/features/plugins/catalog/functions/resolvePluginCatalogSource';
import { readInstalledRuntimePathRoots } from 'src/shared/runtime-paths';

/** 在登记贡献前即可判定来源；旧 active 指针本身不证明发行 provenance。 */
export function isTrustedBackendAssembly(directory: string, manifest: Pick<PluginManifestSummary, 'id' | 'version'>): boolean {
  const roots = readInstalledRuntimePathRoots();
  if (!roots) return false;
  const packaged = requireInstalledDistributionIdentity().packaged;
  const backendDirectDirs = packaged ? [] : readBackendDirectPluginDirsFromEnv();
  const sourceKind =
    !packaged && isDevelopmentPluginDirectory(directory, roots.developmentRoot)
      ? 'official-source'
      : backendDirectDirs.some(value => path.resolve(value) === path.resolve(directory))
        ? 'direct'
        : 'active';
  return isTrustedPluginAssembly(
    {
      pluginId: manifest.id,
      pluginDir: directory,
      version: manifest.version,
      sourceKind,
    },
    {
      packaged,
      workspaceRoot: roots.developmentRoot,
      backendDirectDirs,
      bundledPluginRoot: process.env.LINNYA_RESOLVED_BUNDLED_PLUGIN_ROOT,
      trustedCatalogKeys: resolveTrustedPluginCatalogKeys({ identity: requireInstalledDistributionIdentity(), env: process.env }),
    }
  );
}

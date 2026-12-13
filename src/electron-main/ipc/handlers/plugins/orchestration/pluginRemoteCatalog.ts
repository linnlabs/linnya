import { pluginDiagnostics } from '../../../../../app-hosts/linnya/plugin-registry/diagnostics';
import type { RemotePluginReleaseSource, RemotePluginRuntimeInstaller } from '../../../../../features/plugins/install/definitions/pluginInstall';
import { installRuntimeComponent, isRuntimeComponentCurrent } from '../../../../../features/runtimes/orchestration/installRuntimeComponent';
import { createCatalogPluginReleaseSource } from '../../../../../features/plugins/catalog/orchestration/createCatalogPluginReleaseSource';
import { createPluginCatalogStateStore } from '../../../../../features/plugins/catalog/infrastructure/pluginCatalogStateStore';
import { type PluginCatalogSource } from '../../../../../features/plugins/catalog/functions/resolvePluginCatalogSource';
import { buildPluginRemoteCatalogView, runtimeKey } from '../../../../../features/plugins/catalog/functions/buildPluginRemoteCatalogView';
import { resolveCatalogPlatform } from '../../../../../features/plugins/catalog/functions/resolveCatalogPlatform';
import { fetchVerifiedPluginCatalog } from '../../../../../features/plugins/catalog/orchestration/fetchVerifiedPluginCatalog';
import { RENDERER_UI_VERSION } from '@linnya/renderer-ui/version';
import { type PluginRemoteCatalogResult } from '@app/schemas';
import { PluginOperationError, toPluginOperationError } from '../../../../../features/plugins/install/definitions/pluginOperationError';

import { pluginRequestLogger as logger } from '../functions/pluginRequestErrors';

/** 插件所需原生运行时按同一份已验签 catalog 安装到 LINNYA_RUNTIME_ROOT。 */
export function createOfficialRuntimeInstaller(
  pluginId: string,
  userPluginRoot: string,
  source: PluginCatalogSource,
): RemotePluginRuntimeInstaller {
  const resolveRuntimeRoot = (): string => {
    const runtimeRoot = process.env.LINNYA_RUNTIME_ROOT;
    if (!runtimeRoot) {
      throw new PluginOperationError('source-unavailable', '运行时目录未初始化，不能安装插件所需的运行时', { pluginId });
    }
    return runtimeRoot;
  };
  const readRevocations = () => createPluginCatalogStateStore({ userPluginRoot }).readRevocations();
  return {
    async pending(runtimes) {
      const runtimeRoot = resolveRuntimeRoot();
      const laterRevocations = readRevocations();
      const pending = [];
      for (const runtime of runtimes) {
        const current = await isRuntimeComponentCurrent({ runtimeRoot, runtime, trustedKeys: source.trustedKeys, laterRevocations });
        if (!current) pending.push(runtime);
      }
      return pending;
    },
    async install(runtime, provenance, control) {
      await installRuntimeComponent({
        runtimeRoot: resolveRuntimeRoot(),
        runtime,
        provenance,
        trustedKeys: source.trustedKeys,
        laterRevocations: readRevocations(),
        fetch: globalThis.fetch,
        control,
      });
    },
  };
}

/** 商店展示用：拉取并验签官方 catalog，按本机平台与已装运行时投影为条目。失败只影响远程条目，不影响已装插件。 */
export async function readRemoteCatalog(applicationVersion: string, source: PluginCatalogSource, signal: AbortSignal): Promise<PluginRemoteCatalogResult> {
  const userPluginRoot = process.env.LINNYA_PLUGIN_ROOT;
  const runtimeRoot = process.env.LINNYA_RUNTIME_ROOT;
  try {
    if (!userPluginRoot || !runtimeRoot) {
      throw new PluginOperationError('source-unavailable', '插件或运行时目录未初始化，不能读取远程插件 catalog');
    }
    const target = resolveCatalogPlatform(process.platform, process.arch);
    if (!target) throw new PluginOperationError('incompatible', `当前平台不提供远程插件: ${process.platform}/${process.arch}`);
    const stateStore = createPluginCatalogStateStore({
      userPluginRoot,
      recordDiagnostic: message => pluginDiagnostics.record({ level: 'warn', pluginId: null, capability: null, message }),
    });
    const catalog = await fetchVerifiedPluginCatalog({
      catalogUrl: source.catalogUrl,
      channel: source.channel,
      trustedKeys: source.trustedKeys,
      stateStore,
      signal,
      allowLoopbackHttp: source.allowLoopbackHttp,
    });
    const laterRevocations = stateStore.readRevocations();
    const installedRuntimes = new Set<string>();
    for (const runtime of catalog.runtimes) {
      const runtimeTarget = runtime.targets.find(item => item.platform === target.platform && item.architecture === target.architecture);
      if (!runtimeTarget) continue;
      const current = await isRuntimeComponentCurrent({
        runtimeRoot,
        runtime: { id: runtime.id, version: runtime.version, target: runtimeTarget },
        trustedKeys: source.trustedKeys,
        laterRevocations,
      });
      if (current) installedRuntimes.add(runtimeKey(runtime.id, runtime.version));
    }
    return {
      status: 'available',
      items: buildPluginRemoteCatalogView({
        catalog,
        appVersion: applicationVersion,
        rendererUiVersion: RENDERER_UI_VERSION,
        ...target,
        installedRuntimes,
      }),
    };
  } catch (error) {
    const operationError = toPluginOperationError(error);
    logger.warn('[plugins:remote-catalog] unavailable', { code: operationError.code, message: operationError.message });
    return { status: 'unavailable', code: operationError.code };
  }
}

/** 远程版本来源：只认受信 key 签名的 catalog（官方或源码运行的开发 catalog），并在用户插件根记录高水位。 */
export function createCatalogReleaseSource(pluginId: string, source: PluginCatalogSource): RemotePluginReleaseSource {
  const userPluginRoot = process.env.LINNYA_PLUGIN_ROOT;
  if (!userPluginRoot) {
    throw new PluginOperationError('source-unavailable', '插件目录未初始化，不能读取远程插件 catalog', { pluginId });
  }
  return createCatalogPluginReleaseSource({
    catalogUrl: source.catalogUrl,
    channel: source.channel,
    trustedKeys: source.trustedKeys,
    allowLoopbackHttp: source.allowLoopbackHttp,
    stateStore: createPluginCatalogStateStore({
      userPluginRoot,
      recordDiagnostic: message => pluginDiagnostics.record({ level: 'warn', pluginId, capability: null, message }),
    }),
    platform: process.platform,
    architecture: process.arch,
  });
}

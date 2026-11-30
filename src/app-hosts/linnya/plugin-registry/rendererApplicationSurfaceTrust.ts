import path from 'node:path';
import type { RendererPluginEntry } from 'src/electron-main/plugins/loader/rendererPluginEntries';
import { isTrustedPluginAssembly, type PluginAssemblyTrustInput, type PluginAssemblySource } from './pluginAssemblyTrust';

export interface ApplicationSurfaceTrustInput extends PluginAssemblyTrustInput {
  readonly getRegisteredPluginDirectory: (pluginId: string) => string | undefined;
  readonly recordDiagnostic?: (diagnostic: { readonly pluginId: string; readonly message: string }) => void;
}

/** Renderer 必须与通过装配准入的 Backend 来自同一目录。 */
export function isTrustedPluginSource(entry: PluginAssemblySource, input: ApplicationSurfaceTrustInput): boolean {
  const registeredDirectory = input.getRegisteredPluginDirectory(entry.pluginId);
  return Boolean(entry.pluginDir && registeredDirectory &&
    path.resolve(entry.pluginDir) === path.resolve(registeredDirectory) &&
    isTrustedPluginAssembly(entry, input));
}

/** 产品组合根只授一个已约定场景；插件 manifest/meta 不能自授页面或固定入口。 */
export function mapTrustedRendererApplicationSurfaces(
  entries: readonly RendererPluginEntry[], input: ApplicationSurfaceTrustInput,
): RendererPluginEntry[] {
  const trustedSurfaceRequestCount = entries.filter(entry =>
    entry.requestedApplicationSurfaceSlot === 'knowledge-base' && isTrustedPluginSource(entry, input)
  ).length;
  if (trustedSurfaceRequestCount > 1) {
    input.recordDiagnostic?.({
      pluginId: entries.find(entry => entry.requestedApplicationSurfaceSlot === 'knowledge-base')?.pluginId ?? 'unknown',
      message: `多个可信插件申请同一 application surface，未授予 knowledge-base 槽位（count=${trustedSurfaceRequestCount}）`,
    });
  }
  return entries.map(entry => {
    if (trustedSurfaceRequestCount !== 1 || entry.requestedApplicationSurfaceSlot !== 'knowledge-base' ||
      !isTrustedPluginSource(entry, input)) return entry;
    return { ...entry, applicationSurfaceSlot: 'knowledge-base' };
  });
}

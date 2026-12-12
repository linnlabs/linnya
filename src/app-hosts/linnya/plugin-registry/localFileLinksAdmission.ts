import { randomUUID } from 'node:crypto';
import type { LocalFileLinksAdmission, PluginMeta } from '@app/schemas';
import type { RendererPluginEntry } from 'src/electron-main/plugins/loader/rendererPluginEntries';
import { isTrustedPluginSource, type ApplicationSurfaceTrustInput } from './rendererApplicationSurfaceTrust';

interface Admission {
  token: string;
  version: string;
  directory: string;
}

/** 只在读取装配快照时验证制品。每次使用时复核仍在运行的版本与目录，避免逐格验签。 */
export function createLocalFileLinksAdmission(runtime: {
  meta: (pluginId: string) => Pick<PluginMeta, 'version' | 'name' | 'localizedNames'> | undefined;
  directory: (pluginId: string) => string | undefined;
  enabled: (pluginId: string) => boolean;
}) {
  const current = new Map<string, Admission>();
  return {
    revoke(pluginId: string) {
      current.delete(pluginId);
    },
    attach(entries: readonly RendererPluginEntry[], trust: ApplicationSurfaceTrustInput) {
      const retained = new Set<string>();
      const result = entries.map(entry => {
        const { pluginId, version } = entry;
        const directory = runtime.directory(pluginId);
        if (!entry.requestsLocalFileLinks || !directory || version !== runtime.meta(pluginId)?.version
            || !runtime.enabled(pluginId) || !isTrustedPluginSource(entry, trust)) return entry;
        const previous = current.get(pluginId);
        const token = previous?.version === version && previous.directory === directory
          ? previous.token : randomUUID();
        current.set(pluginId, { token, version, directory });
        retained.add(pluginId);
        return { ...entry, localFileLinksAdmission: token };
      });
      for (const id of current.keys()) if (!retained.has(id)) current.delete(id);
      return result;
    },
    resolve(token: unknown): LocalFileLinksAdmission | null {
      for (const [id, entry] of current) {
        if (entry.token !== token) continue;
        const meta = runtime.meta(id);
        if (runtime.enabled(id) && meta?.version === entry.version && runtime.directory(id) === entry.directory) {
          return { id, name: meta.name, ...(meta.localizedNames && { localizedNames: meta.localizedNames }) };
        }
        current.delete(id);
      }
      return null;
    },
  };
}

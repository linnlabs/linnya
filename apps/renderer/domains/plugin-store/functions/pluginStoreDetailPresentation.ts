import type {
  PluginRemoteCatalogAvailability,
  PluginRemoteCatalogItem,
  PluginStoreDetail,
} from '@app/schemas';
import { resolveRuntimeDisplayName } from './pluginRemoteInstallPresentation';
import { canInstallPluginFromBundled } from './pluginStorePresentation';
import type { PluginStoreText } from '../definitions/pluginStoreMessages';

type RemoteInstallableAvailability = Extract<PluginRemoteCatalogAvailability, { status: 'installable' }>;

/** 详情里“能从 catalog 下载安装”的那一份来源；已有随包来源、已安装或 catalog 不可装时没有。 */
export function resolveRemoteInstallable(
  detail: PluginStoreDetail,
  remote: PluginRemoteCatalogItem | undefined,
): RemoteInstallableAvailability | null {
  if (detail.state !== 'missing' || canInstallPluginFromBundled(detail)) return null;
  return remote?.availability.status === 'installable' ? remote.availability : null;
}

export function resolveRemoteSizeText(
  availability: RemoteInstallableAvailability | null,
  text: PluginStoreText,
): string | null {
  return availability
    ? text.message('pluginStore.fact.sizeRemote', {
      download: text.formatBytes(availability.downloadBytes),
      installed: text.formatBytes(availability.unpackedBytes),
    })
    : null;
}

function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

/** 安装前提示：随插件一起下载的运行时组件；本机已有的运行时说明不会重复下载。 */
export function resolveRuntimeNotes(
  availability: RemoteInstallableAvailability | null,
  text: PluginStoreText,
): string[] {
  return (availability?.runtimes ?? []).map(runtime => {
    const params = {
      runtimeName: resolveRuntimeDisplayName(runtime.id, text.message),
      runtimeLabel: capitalize(runtime.id),
      version: runtime.version,
    };
    return runtime.installed
      ? text.message('pluginStore.runtime.installed', params)
      : text.message('pluginStore.runtime.included', { ...params, size: text.formatBytes(runtime.downloadBytes) });
  });
}

export function buildCapabilitySectionTitle(
  kind: 'skill' | 'agent',
  count: number,
  text: PluginStoreText,
): string {
  if (kind === 'skill') {
    return text.message(count === 1
      ? 'pluginStore.section.skill'
      : 'pluginStore.section.skills');
  }
  return text.message(count === 1
    ? 'pluginStore.section.agent'
    : 'pluginStore.section.agents');
}

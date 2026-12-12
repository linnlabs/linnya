import type { LocalFileLinksPort } from '@linnya/plugin-host-contract/renderer/localFileLinks';

interface Binding {
  admission: string;
  port: LocalFileLinksPort;
  revoke(): void;
}
const bindings = new Map<string, Binding>();

export function getLocalFileLinks(pluginId: string): LocalFileLinksPort | undefined {
  return bindings.get(pluginId)?.port;
}

/** 刷新其他插件时保留既有接收区。换版本或停用必须同时撤回已被组件缓存的门面。 */
export function syncLocalFileLinks(pluginId: string, admission?: string) {
  const previous = bindings.get(pluginId);
  if (previous?.admission === admission) return;
  previous?.revoke();
  bindings.delete(pluginId);
  if (admission && window.electronAPI?.createLocalFileLinks) {
    bindings.set(pluginId, { admission, ...window.electronAPI.createLocalFileLinks(admission) });
  }
}

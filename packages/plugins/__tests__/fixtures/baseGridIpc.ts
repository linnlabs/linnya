import { vi } from 'vitest';
import { createBackendPluginRendererEvent } from 'src/plugin-sdk/backend/pluginIpcRuntime';
import { withActionActor } from 'src/domains/action-ledger';
import type { BackendPluginIpcHandler } from '@plugin/backend/pluginIpcRuntime';

/** 只替换跨进程传输，响应仍经正常的 SDK 校验。 */
export function installGridIpcBridge(handlers: Map<string, BackendPluginIpcHandler>) {
  vi.stubGlobal('CSS', { escape: (id: string) => encodeURIComponent(id) });
  vi.stubGlobal('electronAPI', {
    'plugin:invoke': async (pluginId: string, channel: string, request: unknown) => {
      const handler = handlers.get(channel);
      if (!handler) throw new Error('缺少行窗口通道');
      const event = createBackendPluginRendererEvent({
        pluginId,
        rendererSessionId: 'grid-test',
        signal: new AbortController().signal,
      });
      return withActionActor({ kind: 'user' }, () => handler(event, request));
    },
  });
}

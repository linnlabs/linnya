import type Database from 'better-sqlite3';
import { invokeBackendPluginIpcHandler } from '@plugin/backend/pluginIpcRuntime';
import { dispatchPluginInvoke } from 'src/electron-main/ipc/handlers/plugins/pluginInvokeDispatcher';
import { getRegisteredBackendPluginIpcChannels } from '../../../plugin-registry/builtin';
import { getPluginRuntimeState } from '../../../plugin-registry/pluginRuntimeState';
import type { BackendRendererRequestRegistryPort } from '../definitions/backendRendererRequest';
import { createPluginRendererEvent } from './createPluginRendererEvent';

/**
 * 已启用插件的界面请求入口。插件拿到的事件由 Host 创建：会话、取消信号和行动账本登记口，
 * 不接受业务 payload 代填身份。
 */
export function registerPluginInvokeRequest(
  registry: BackendRendererRequestRegistryPort,
  readDb: () => Database.Database,
): void {
  registry.handleWithContext('plugin:invoke', (context, request) =>
    dispatchPluginInvoke(context && createPluginRendererEvent(context, readDb), request, {
      getRuntimeState: getPluginRuntimeState,
      listAllowedChannels: getRegisteredBackendPluginIpcChannels,
      invokeHandler: invokeBackendPluginIpcHandler,
    })
  );
}

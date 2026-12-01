import type { BackendPluginIpcHandler } from '@linnya/plugin-host-contract/backend/pluginIpcRuntime';
import type { BackendPluginRendererContext } from '@linnya/plugin-host-contract/backend/pluginIpcRuntime';
import type { BackendPluginUploadContext } from '@linnya/plugin-host-contract/backend/pluginIpcRuntime';

export type {
  BackendPluginIpcHandler,
  BackendPluginRendererContext,
  BackendPluginUploadContext,
} from '@linnya/plugin-host-contract/backend/pluginIpcRuntime';

const uploadContexts = new WeakMap<object, BackendPluginUploadContext>();
const rendererContexts = new WeakMap<object, BackendPluginRendererContext>();

/** 仅 Host 路由使用；不在公共合同导出创建器。 */
export function createBackendPluginUploadEvent(context: BackendPluginUploadContext): object {
  const event = Object.freeze({});
  uploadContexts.set(event, context);
  return event;
}

export function readBackendPluginUploadContext(
  event: unknown
): BackendPluginUploadContext | undefined {
  return typeof event === 'object' && event !== null ? uploadContexts.get(event) : undefined;
}

/**
 * 仅 Host 的 Renderer 插件请求入口使用：把这次请求的会话、取消信号和行动账本登记口交给插件。
 * 登记口是函数，不能靠结构识别，所以与上传一样按事件对象登记；不在公共合同导出创建器。
 */
export function createBackendPluginRendererEvent(context: BackendPluginRendererContext): object {
  const event = Object.freeze({});
  rendererContexts.set(event, context);
  return event;
}

export function readBackendPluginRendererContext(
  event: unknown
): BackendPluginRendererContext | undefined {
  return typeof event === 'object' && event !== null ? rendererContexts.get(event) : undefined;
}

const handlersByPluginAndChannel = new Map<string, BackendPluginIpcHandler>();

function keyOf(pluginId: string, channel: string): string {
  return `${pluginId}:${channel}`;
}

export function registerBackendPluginIpcHandler(
  pluginId: string,
  channel: string,
  handler: BackendPluginIpcHandler
): void {
  const normalizedPluginId = pluginId.trim();
  const normalizedChannel = channel.trim();
  if (!normalizedPluginId || !normalizedChannel) {
    throw new Error('[pluginIpcRuntime] pluginId/channel 不能为空');
  }

  handlersByPluginAndChannel.set(keyOf(normalizedPluginId, normalizedChannel), handler);
}

export function clearBackendPluginIpcHandlersForPlugin(pluginId: string): void {
  const normalizedPluginId = pluginId.trim();
  if (!normalizedPluginId) {
    throw new Error('[pluginIpcRuntime] pluginId 不能为空');
  }
  const prefix = `${normalizedPluginId}:`;
  for (const key of Array.from(handlersByPluginAndChannel.keys())) {
    if (key.startsWith(prefix)) {
      handlersByPluginAndChannel.delete(key);
    }
  }
}

export function hasBackendPluginIpcHandler(pluginId: string, channel: string): boolean {
  return handlersByPluginAndChannel.has(keyOf(pluginId, channel));
}

export async function invokeBackendPluginIpcHandler(
  pluginId: string,
  channel: string,
  event: unknown,
  payload: unknown
): Promise<unknown> {
  const handler = handlersByPluginAndChannel.get(keyOf(pluginId, channel));
  if (!handler) {
    throw new Error(`[pluginIpcRuntime] 未注册插件 IPC handler: ${pluginId}/${channel}`);
  }
  return handler(event, payload);
}

export function clearBackendPluginIpcHandlersForTest(): void {
  handlersByPluginAndChannel.clear();
}

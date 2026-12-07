import type { RendererPluginIpcResult } from '@plugin/renderer/pluginIpcClient';

// 独立开发页不连桌面宿主 IPC；按应用失败返回，让组件走开发夹具回调。
export async function invokeRendererPluginIpc<T>(): Promise<RendererPluginIpcResult<T>> {
  return {
    success: false,
    error: 'Standalone dev page has no host IPC',
    failureKind: 'application',
  };
}

export async function invokeRendererPluginGeneration<T>(): Promise<RendererPluginIpcResult<T>> {
  return {
    success: false,
    error: 'Standalone dev page has no host IPC',
    failureKind: 'application',
  };
}

export async function invokeRendererPluginClaimRevocation<T>(): Promise<RendererPluginIpcResult<T>> {
  return {
    success: false,
    error: 'Standalone dev page has no host IPC',
    failureKind: 'application',
  };
}

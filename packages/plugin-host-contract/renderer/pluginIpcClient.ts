import type { UserFacingMessage } from '@app/schemas';

export type RendererPluginIpcResult<T> =
  | { readonly success: true; readonly data: T }
  | {
      readonly success: false;
      readonly error: string;
      readonly failureKind: 'application' | 'delivery_unknown';
      readonly userMessage?: UserFacingMessage;
    };

export declare function invokeRendererPluginIpc<T>(
  pluginId: string,
  channel: string,
  payload: unknown
): Promise<RendererPluginIpcResult<T>>;

/** 从生成或重试按钮调用。Host 自己确认插件后端提交的项目与项数，返回原 handler 的结果。 */
export declare function invokeRendererPluginGeneration<T>(pluginId: string, channel: string, payload: unknown): Promise<RendererPluginIpcResult<T>>;

/** 在用户实际点击或按键时调用；本次后端事件只能收回指定项目、行和版本的领取。 */
export declare function invokeRendererPluginClaimRevocation<T>(pluginId: string, channel: string,
  target: import('@app/schemas').RecordClaimRevocationTarget, payload: unknown): Promise<RendererPluginIpcResult<T>>;

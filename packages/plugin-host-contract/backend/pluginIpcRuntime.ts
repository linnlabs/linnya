import type { BackendPluginDocumentChangeRecorder } from './documentChange';

/**
 * 插件后端 IPC handler 的结构契约；handler 注册表仍由 host SDK 门面持有。
 */
export type BackendPluginIpcHandler = (
  event: unknown,
  payload: unknown
) => Promise<unknown> | unknown;

/** Host 创建的本地上下文；跨进程只传会话 ID，绝不把 Electron 对象交给插件。 */
export interface BackendPluginRendererContext {
  /** Host 按已分派的 IPC 目标固定插件身份。 */
  readonly pluginId?: string;
  readonly rendererSessionId: string;
  /** 随本次调用超时或会话关闭而中止。 */
  readonly signal: AbortSignal;
  /** 已接纳且由 Renderer 后续查询结果的任务可以使用会话寿命。 */
  readonly sessionSignal?: AbortSignal;
  /**
   * 用户在插件界面里改了用户文档时，在插件自己的提交事务里登记（细账）。执行者是这次界面请求的用户，
   * 项目由 Host 按文档所在位置得出；用户批准某次运行留下的待确认改动时带上 `authorRunId`。
   * 没有行动账本的宿主不提供，此时改动不入账。
   */
  readonly recordDocumentChange?: BackendPluginDocumentChangeRecorder;
}

export declare function readBackendPluginRendererContext(
  event: unknown
): BackendPluginRendererContext | undefined;

/** 仅固定上传路由能创建；普通 JSON IPC 不能授予本机文件访问。 */
export interface BackendPluginUploadContext {
  readonly file: { readonly path: string; readonly name: string; readonly size: number };
  readonly signal: AbortSignal;
  /** 任务正式接纳文件后调用；此前所有退出路径由 Host 删除临时上传。 */
  acceptFile(): void;
}

export declare function readBackendPluginUploadContext(
  event: unknown
): BackendPluginUploadContext | undefined;

/**
 * 插件 Backend 自己管理生命周期的 Node 线程。
 *
 * Host 只负责把线程的 stdout/stderr 接到诊断流：App Server 的 stdout 是控制协议，线程或其依赖打印一行
 * 就会让整个后台退出。线程何时创建、复用、终止仍归插件；这不是线程池，也不做路径准入或环境裁剪。
 * 任务队列形态的工作改用 `backend/workerQueue`。
 */
export interface PluginWorkerThreadOptions {
  /** 诊断与调试器里显示的线程名。 */
  readonly name?: string;
}

/** Node `Worker` 中插件可用的那一部分；类型只描述结构，不依赖 Node 类型声明。 */
export interface PluginWorkerThread {
  postMessage(message: unknown, transferList?: readonly ArrayBuffer[]): void;
  on(event: 'message', listener: (message: unknown) => void): this;
  on(event: 'error', listener: (error: Error) => void): this;
  on(event: 'exit', listener: (exitCode: number) => void): this;
  once(event: 'message', listener: (message: unknown) => void): this;
  once(event: 'error', listener: (error: Error) => void): this;
  once(event: 'exit', listener: (exitCode: number) => void): this;
  removeListener(event: 'message', listener: (message: unknown) => void): this;
  removeListener(event: 'error', listener: (error: Error) => void): this;
  removeListener(event: 'exit', listener: (exitCode: number) => void): this;
  /** 让空闲线程不阻止进程退出 / 恢复阻止。 */
  ref(): void;
  unref(): void;
  terminate(): Promise<number>;
}

/** `entryPath` 是插件自己解析出的 Worker 产物绝对路径。 */
export declare function createPluginWorkerThread(
  entryPath: string,
  options?: PluginWorkerThreadOptions,
): PluginWorkerThread;

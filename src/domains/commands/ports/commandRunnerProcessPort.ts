import type { CommandRunnerRequestV1 } from '@app/schemas/commands';

export interface CommandRunnerProcessHandlers {
  onMessage(message: unknown): void;
  onDiagnostic(bytes: Uint8Array): void;
  onDisconnect(): void;
  onError(error: unknown): void;
  onClose(): void;
}

export interface CommandRunnerProcessForkOptions {
  /**
   * 仅由预热池在提前创建空白载体时传入：要求 runner 在完成模块加载与 schema 预热后
   * 发送宿主级内部 ready 帧（池子必须消费该帧，绝不透传给 command lifecycle）。
   * 该标志属于宿主级静态配置，绝不携带任何会话、权限、运行身份或命令请求字段。
   */
  readonly emitReady?: boolean;
}

/**
 * 一次性 helper 的宿主控制面。业务 child、PID、stdio 和 Node ChildProcess 都留在 adapter 内，
 * host 只发送已冻结的 runner wire，并观察消息与最终 close。
 */
export interface CommandRunnerProcessControl {
  send(request: CommandRunnerRequestV1): Promise<void>;
  disconnect(): void;
  kill(): void;
}

/**
 * 一次性命令 runner 载体端口。
 *
 * 空白载体合同：
 * - 允许在审批或 Prepared runtime 的 start() 之前提前 fork 空白载体进程，以摊销 Node 与依赖冷启动；
 * - fork 的 argv 与 env 只能包含宿主级静态事实（例如 runner 入口路径、平台 runtime 描述、最小 helper PATH，
 *   以及可选的宿主级 ready 握手开关）；
 * - 任何与会话（conversation_id）、运行（agent_run_id / origin_tool_call_id / command_execution_id /
 *   owner_generation_id）、权限快照、cwd、命令正文、用户环境变量或内部短期 token 相关的数据，都严禁出现在
 *   fork 的 argv/env 中，只能在审批通过并完成 claim 之后，通过单次 `send(command_runner_start)` 送达；
 * - 每个空白载体至多承接一次 execution；未领取期间收到的任意异常、消息或关闭都必须立即退役，绝不泄漏给后续命令。
 */
export interface CommandRunnerProcessPort {
  fork(
    handlers: CommandRunnerProcessHandlers,
    options?: CommandRunnerProcessForkOptions,
  ): CommandRunnerProcessControl;
}

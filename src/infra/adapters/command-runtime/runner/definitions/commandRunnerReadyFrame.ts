import { z } from 'zod';

/**
 * 宿主向一次性 Node runner 传递的纯宿主级启动开关：仅请求 runner 在完成模块加载与
 * schema 预热后发出单次内部 ready 帧，绝不携带任何会话、运行身份、权限或命令数据。
 */
export const COMMAND_RUNNER_EMIT_READY_ARG = '--emit-ready' as const;

const CommandRunnerReadyFrameV1Schema = z.object({
  protocol_version: z.literal(1),
  kind: z.literal('command_runner_ready'),
}).strict();

export type CommandRunnerReadyFrameV1 = z.infer<typeof CommandRunnerReadyFrameV1Schema>;

/** 仅由预热池消费的内部就绪帧，严禁透传给 command lifecycle。 */
export const COMMAND_RUNNER_READY_FRAME: CommandRunnerReadyFrameV1 = Object.freeze({
  protocol_version: 1,
  kind: 'command_runner_ready',
});

export function isCommandRunnerReadyFrame(value: unknown): value is CommandRunnerReadyFrameV1 {
  if (typeof value !== 'object' || value === null || !('kind' in value)) return false;
  if (value.kind !== 'command_runner_ready') return false;
  return CommandRunnerReadyFrameV1Schema.safeParse(value).success;
}

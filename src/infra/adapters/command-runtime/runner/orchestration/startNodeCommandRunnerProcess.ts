import type { CommandRunnerEventV1 } from '@app/schemas/commands';

import {
  COMMAND_RUNNER_EMIT_READY_ARG,
  COMMAND_RUNNER_READY_FRAME,
} from '../definitions/commandRunnerReadyFrame';
import { prewarmCommandRunnerSchemas } from '../functions/prewarmCommandRunnerSchemas';
import {
  runCommandRunnerProcess,
  type CommandRunnerProcessLaunchers,
} from './runCommandRunnerProcess';

function sendRunnerIpcMessage(message: unknown): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (typeof process.send !== 'function' || !process.connected) {
      reject(new Error('command runner IPC channel is unavailable'));
      return;
    }
    try {
      process.send(message, (error: Error | null) => {
        if (error) reject(error);
        else resolve();
      });
    } catch (error) {
      reject(error);
    }
  });
}

function sendRunnerEvent(event: CommandRunnerEventV1): Promise<void> {
  return sendRunnerIpcMessage(event);
}

/**
 * Node 一次性命令 runner 的共享 IPC 启动编排。
 *
 * 各平台独立入口只负责构造平台 launchers，IPC 接入、预热期 Zod 跑热与内部 ready 帧
 * 发送统一归口在这里，避免按平台拆分入口后出现两套握手语义。
 */
export function startNodeCommandRunnerProcess(
  launchers: CommandRunnerProcessLaunchers,
  options: {
    readonly argv?: readonly string[];
  } = {},
): void {
  const argv = options.argv ?? process.argv;
  const controller = runCommandRunnerProcess({
    sendEvent: sendRunnerEvent,
    writeDiagnostic(message) {
      process.stderr.write(`[command-runner] ${message}\n`);
    },
    finish(exitCode) {
      process.exitCode = exitCode;
      if (process.connected) process.disconnect();
    },
  }, launchers);

  const emitReady = argv.includes(COMMAND_RUNNER_EMIT_READY_ARG);
  if (emitReady) {
    // 预热期尚未承接任何命令，先用固定无用户样例完成 Zod schema 惰性编译与 JIT，
    // 再回报 ready，避免把编译开销留到首条真实命令的关键路径上。
    prewarmCommandRunnerSchemas();
  }

  if (typeof process.send !== 'function' || !process.connected) {
    controller.ownerEnded();
    return;
  }

  if (emitReady) {
    // 必须在开始消费入站 start 请求前先排队发送 ready 帧：即使空白载体在 booting 期
    // 被提前领取，ready 也永远早于 started 发出，并由预热装饰器消费而不透传给 lifecycle。
    void sendRunnerIpcMessage(COMMAND_RUNNER_READY_FRAME).catch(() => {
      if (!process.connected) controller.ownerEnded();
      else controller.transportFailed('command runner failed to publish ready frame');
    });
  }

  process.on('message', controller.acceptRequest);
  process.once('disconnect', controller.ownerEnded);
}

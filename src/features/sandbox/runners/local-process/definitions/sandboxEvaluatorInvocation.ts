import path from 'node:path';

import { z } from 'zod';
import { SandboxRunTokenSchema, SANDBOX_MAILBOX_PROTOCOL_VERSION } from './sandboxMailboxProtocol.js';
import { parseSandboxHeapLimitMb } from './sandboxRuntimeLimits.js';

export const SANDBOX_EVALUATOR_WAIT_FOR_START = '--wait-for-start';
export const SANDBOX_EVALUATOR_START_MAX_BYTES = 8 * 1024;

// ENQ / ACK 都不能作为 JSON 的起始字节。应答只证明预热进程能接单，不属于业务控制帧。
export const SANDBOX_EVALUATOR_START_PROBE = 0x05;
export const SANDBOX_EVALUATOR_START_ACK = 0x06;

/** 只允许一次性身份和绝对目录经私有管道交付，不能借启动通道绕过 mailbox。 */
export const SandboxEvaluatorStartSchema = z.object({
  runToken: SandboxRunTokenSchema,
  runDirectory: z.string().refine(path.isAbsolute),
}).strict();

/**
 * Evaluator argv 只包含 Node heap flag、固定入口、协议身份和资源上限。
 * 源码与 globals 仍只能经私有 mailbox 传递。
 */
export function buildSandboxEvaluatorInvocationArgv(input: {
  readonly entryPath: string;
  readonly runToken: string | undefined;
  readonly maximumHeapMb: number;
}): readonly string[] {
  if (!path.isAbsolute(input.entryPath)) {
    throw new Error('sandbox evaluator entry path must be absolute');
  }
  const maximumHeapMb = parseSandboxHeapLimitMb(input.maximumHeapMb);
  return Object.freeze([
    `--max-old-space-size=${maximumHeapMb}`,
    input.entryPath,
    String(SANDBOX_MAILBOX_PROTOCOL_VERSION),
    input.runToken ?? SANDBOX_EVALUATOR_WAIT_FOR_START,
    String(maximumHeapMb),
  ]);
}

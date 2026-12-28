import { Buffer } from 'node:buffer';
import { z } from 'zod';

export const PLUGIN_CLI_BRIDGE_PROTOCOL_VERSION = 2 as const;
export const PLUGIN_CLI_MAX_ARG_COUNT = 64;
export const PLUGIN_CLI_MAX_ARG_LENGTH = 4_096;
/** 桥仍是有界的 buffered plugin contract；预算按 stdout + stderr 的 UTF-8 bytes 计算。 */
export const PLUGIN_CLI_MAX_OUTPUT_BYTES = 8 * 1_024 * 1_024;
/** 与 Commands raw output event 使用同一安全帧量级，但协议所有权仍留在 bridge。 */
export const PLUGIN_CLI_OUTPUT_FRAME_BYTES = 64 * 1_024;
const PLUGIN_CLI_OUTPUT_FRAME_BASE64_LENGTH = Math.ceil(
  PLUGIN_CLI_OUTPUT_FRAME_BYTES / 3,
) * 4;

/** 一行命令里 `linnya` 后面的词。对话 Shell 与外部终端用同一组上限，同一行命令不会只在一边放得下。 */
export const LinnyaCommandArgvSchema = z.array(
  z.string()
    .max(PLUGIN_CLI_MAX_ARG_LENGTH, `One argument can have at most ${PLUGIN_CLI_MAX_ARG_LENGTH} characters. Put long input in a file.`)
    .refine(value => !value.includes('\0'), 'Arguments must not contain NUL.'),
).max(PLUGIN_CLI_MAX_ARG_COUNT, `A command can have at most ${PLUGIN_CLI_MAX_ARG_COUNT} arguments.`);

/** 客户端只转交整行参数；放不放得下、由谁执行都在 Host 判断（`resolveLinnyaCommandTarget`）。 */
const PluginCliBridgeInvocationRequestSchema = z.object({
  protocol_version: z.literal(PLUGIN_CLI_BRIDGE_PROTOCOL_VERSION),
  argv: z.array(z.string()),
}).strict();
export type PluginCliBridgeInvocationRequest = z.infer<
  typeof PluginCliBridgeInvocationRequestSchema
>;

const PluginCliExecutionResultShapeSchema = z.object({
  exitCode: z.number().int().min(0).max(255).safe(),
  stdout: z.string(),
  stderr: z.string(),
}).strict();

function outputByteLength(result: { readonly stdout: string; readonly stderr: string }): number {
  return Buffer.byteLength(result.stdout, 'utf8') + Buffer.byteLength(result.stderr, 'utf8');
}

export const PluginCliExecutionResultSchema = PluginCliExecutionResultShapeSchema.superRefine(
  (result, context) => {
    const observedBytes = outputByteLength(result);
    if (observedBytes <= PLUGIN_CLI_MAX_OUTPUT_BYTES) return;
    context.addIssue({
      code: 'custom',
      message: `combined stdout and stderr must not exceed ${PLUGIN_CLI_MAX_OUTPUT_BYTES} UTF-8 bytes`,
    });
  },
);
export type PluginCliExecutionResult = z.infer<typeof PluginCliExecutionResultSchema>;

export class PluginCliOutputLimitExceededError extends Error {
  constructor(
    readonly observedBytes: number,
    readonly maxBytes: number,
  ) {
    super(`Plugin CLI output is ${observedBytes} bytes; maximum is ${maxBytes} bytes.`);
    this.name = 'PluginCliOutputLimitExceededError';
  }
}

const PluginCliBridgeOutputFrameSchema = z.object({
  protocol_version: z.literal(PLUGIN_CLI_BRIDGE_PROTOCOL_VERSION),
  kind: z.literal('plugin_cli_output'),
  channel: z.enum(['stdout', 'stderr']),
  bytes_base64: z.string().max(PLUGIN_CLI_OUTPUT_FRAME_BASE64_LENGTH),
}).strict();

const PluginCliBridgeTerminalFrameSchema = z.object({
  protocol_version: z.literal(PLUGIN_CLI_BRIDGE_PROTOCOL_VERSION),
  kind: z.literal('plugin_cli_terminal'),
  exit_code: z.number().int().min(0).max(255).safe(),
}).strict();

export const PluginCliBridgeFailureCodeSchema = z.enum([
  'invalid_arguments',
  'plugin_unavailable',
  'permission_denied',
  'cancelled',
  'output_limit_exceeded',
  'runtime_failure',
]);
export type PluginCliBridgeFailureCode = z.infer<
  typeof PluginCliBridgeFailureCodeSchema
>;

const PluginCliBridgeFailureFrameSchema = z.object({
  protocol_version: z.literal(PLUGIN_CLI_BRIDGE_PROTOCOL_VERSION),
  kind: z.literal('plugin_cli_failure'),
  code: PluginCliBridgeFailureCodeSchema,
  message: z.string().min(1).max(1_024),
  exit_code: z.number().int().min(1).max(255).safe(),
}).strict();

export const PluginCliBridgeFrameSchema = z.discriminatedUnion('kind', [
  PluginCliBridgeOutputFrameSchema,
  PluginCliBridgeTerminalFrameSchema,
  PluginCliBridgeFailureFrameSchema,
]);
export type PluginCliBridgeFrame = z.infer<typeof PluginCliBridgeFrameSchema>;

export function parsePluginCliBridgeInvocationRequest(
  value: unknown,
): PluginCliBridgeInvocationRequest {
  return PluginCliBridgeInvocationRequestSchema.parse(value);
}

export function parsePluginCliExecutionResult(value: unknown): PluginCliExecutionResult {
  const result = PluginCliExecutionResultShapeSchema.parse(value);
  const observedBytes = outputByteLength(result);
  if (observedBytes > PLUGIN_CLI_MAX_OUTPUT_BYTES) {
    throw new PluginCliOutputLimitExceededError(
      observedBytes,
      PLUGIN_CLI_MAX_OUTPUT_BYTES,
    );
  }
  return result;
}

export function parsePluginCliBridgeFrame(value: unknown): PluginCliBridgeFrame {
  return PluginCliBridgeFrameSchema.parse(value);
}

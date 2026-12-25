import { z } from 'zod';
import { NonEmptyStringSchema, NonNegativeIntegerSchema } from '../scalar-schemas';

import {
  COMMAND_RUNTIME_PROTOCOL_VERSION,
  CommandExecutionIdentitySchema,
  type CommandExecutionIdentity,
} from './commandExecution';
import { CommandLaunchSnapshotV1Schema } from './commandLaunch';
import {
  CommandOutputBytesSchema,
  CommandOutputInterruptionReasonSchema,
  CommandOutputSequenceSchema,
  CommandPipeOutputChannelSchema,
  CommandPtyOutputChannelSchema,
  MAX_COMMAND_OUTPUT_EVENT_BYTES,
  type CommandOutputBytes,
  type CommandOutputSequence,
  type CommandPipeOutputChannel,
} from './commandOutput';
import {
  CommandExecutionTerminalV1Schema,
  CommandOwnerTerminationCauseSchema,
} from './commandOutcome';
import {
  ProcessInteractionActionV1Schema,
  ProcessInteractionRejectionCodeSchema,
} from './processControl';

export const CommandRunnerInteractionIdSchema = NonNegativeIntegerSchema.safe()
  .brand<'CommandRunnerInteractionId'>();
export type CommandRunnerInteractionId = z.infer<
  typeof CommandRunnerInteractionIdSchema
>;

const CommandRunnerInternalEnvironmentNameSchema = z.string()
  .regex(/^LINNYA_INTERNAL_[A-Z0-9_]+$/)
  .max(128);

/**
 * 只在 Main -> 一次性 runner wire 中传递的宿主私有环境。
 *
 * 它刻意不属于 CommandLaunchSnapshot：Host 不把这些短期凭证写入用户环境快照、审批、
 * 审计或 Renderer。子 Shell 本身仍能读取自己的真实进程环境；安全边界依赖短生命周期和窄能力。
 * 固定前缀也防止 adapter 借这个口覆盖 PATH、HOME 或用户变量。
 */
export const CommandRunnerInternalEnvironmentV1Schema = z.record(
  CommandRunnerInternalEnvironmentNameSchema,
  z.string().max(8_192).refine(value => !value.includes('\0'), 'value must not contain NUL'),
).superRefine((environment, context) => {
  if (Object.keys(environment).length > 16) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'command runner internal environment exceeds the entry limit',
    });
  }
});
export type CommandRunnerInternalEnvironmentV1 = z.infer<
  typeof CommandRunnerInternalEnvironmentV1Schema
>;

const NonNegativeByteCountSchema = NonNegativeIntegerSchema.safe();
const DIRECT_RAW_PATH_MAX_LENGTH = 4_096;
const SHA256_HEX_PATTERN = /^[a-f0-9]{64}$/;

function isAbsoluteFilePath(value: string): boolean {
  return value.startsWith('/')
    || /^[A-Za-z]:[\\/]/.test(value)
    || /^\\\\[^\\/]+\\[^\\/]+/.test(value);
}

const CommandRunnerDirectRawOutputPathSchema = NonEmptyStringSchema
  .max(DIRECT_RAW_PATH_MAX_LENGTH)
  .refine(
    value => value.trim().length > 0 && !value.includes('\0'),
    'direct raw output path must not be blank or contain NUL',
  )
  .refine(
    isAbsoluteFilePath,
    'direct raw output path must be an absolute POSIX or Windows path',
  );

/**
 * 只在 Host -> 一次性 runner wire 中传递的宿主私有原始输出路径。
 *
 * 它刻意不属于 CommandLaunchSnapshot：Host 不把内部 raw 文件路径写入审批、
 * 审计、用户环境变量或 Renderer。runner 按需延迟打开并在写完后关闭，随后由 Host
 * 核验并发布正式 manifest。
 */
export const CommandRunnerDirectPipeRawOutputV1Schema = z.object({
  mode: z.literal('pipe'),
  stdout_path: CommandRunnerDirectRawOutputPathSchema,
  stderr_path: CommandRunnerDirectRawOutputPathSchema,
}).strict().superRefine((output, context) => {
  if (output.stdout_path === output.stderr_path) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['stderr_path'],
      message: 'direct raw stdout_path and stderr_path must be distinct',
    });
  }
});
export type CommandRunnerDirectPipeRawOutputV1 = z.infer<
  typeof CommandRunnerDirectPipeRawOutputV1Schema
>;

export const CommandRunnerDirectRawOutputV1Schema = CommandRunnerDirectPipeRawOutputV1Schema;
export type CommandRunnerDirectRawOutputV1 = z.infer<
  typeof CommandRunnerDirectRawOutputV1Schema
>;

export const CommandRunnerDirectRawWriteFailureCodeSchema = z.enum([
  'storage_full',
  'quota_exceeded',
  'permission_denied',
  'path_unavailable',
  'io_failure',
]);
export type CommandRunnerDirectRawWriteFailureCode = z.infer<
  typeof CommandRunnerDirectRawWriteFailureCodeSchema
>;

export const CommandRunnerDirectRawWriteFailureV1Schema = z.object({
  code: CommandRunnerDirectRawWriteFailureCodeSchema,
  stage: z.enum(['open', 'append', 'finalize']),
  occurred_at_ms: NonNegativeByteCountSchema,
  last_persisted_offset: NonNegativeByteCountSchema,
}).strict();
export type CommandRunnerDirectRawWriteFailureV1 = z.infer<
  typeof CommandRunnerDirectRawWriteFailureV1Schema
>;

const CommandRunnerDirectRawWritePersistedV1Schema = z.object({
  status: z.literal('persisted'),
  inline_delivered_bytes: NonNegativeByteCountSchema,
  persisted_bytes: NonNegativeByteCountSchema,
  sha256: z.string().regex(SHA256_HEX_PATTERN),
}).strict();

const CommandRunnerDirectRawWriteFailedV1Schema = z.object({
  status: z.literal('failed'),
  inline_delivered_bytes: NonNegativeByteCountSchema,
  persisted_bytes: NonNegativeByteCountSchema,
  failure: CommandRunnerDirectRawWriteFailureV1Schema,
}).strict();

export const CommandRunnerDirectRawWriteV1Schema = z.discriminatedUnion('status', [
  CommandRunnerDirectRawWritePersistedV1Schema,
  CommandRunnerDirectRawWriteFailedV1Schema,
]).superRefine((write, context) => {
  if (write.status === 'failed' && write.failure.last_persisted_offset !== write.persisted_bytes) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['failure', 'last_persisted_offset'],
      message: 'direct raw write failure offset must match persisted_bytes',
    });
  }
});
export type CommandRunnerDirectRawWriteV1 = z.infer<
  typeof CommandRunnerDirectRawWriteV1Schema
>;

const CommandRunnerStartRequestV1Schema = z.object({
  protocol_version: z.literal(COMMAND_RUNTIME_PROTOCOL_VERSION),
  kind: z.literal('command_runner_start'),
  launch: CommandLaunchSnapshotV1Schema,
  internal_environment: CommandRunnerInternalEnvironmentV1Schema.optional(),
  direct_raw_output: CommandRunnerDirectRawOutputV1Schema.optional(),
}).strict();

const CommandRunnerStopRequestV1Schema = z.object({
  protocol_version: z.literal(COMMAND_RUNTIME_PROTOCOL_VERSION),
  kind: z.literal('command_runner_stop'),
  identity: CommandExecutionIdentitySchema,
  cause: CommandOwnerTerminationCauseSchema,
}).strict();

const CommandRunnerInteractionRequestV1Schema = z.object({
  protocol_version: z.literal(COMMAND_RUNTIME_PROTOCOL_VERSION),
  kind: z.literal('command_runner_interaction'),
  identity: CommandExecutionIdentitySchema,
  interaction_id: CommandRunnerInteractionIdSchema,
  action: ProcessInteractionActionV1Schema,
}).strict();

export const CommandRunnerRequestV1Schema = z.discriminatedUnion('kind', [
  CommandRunnerStartRequestV1Schema,
  CommandRunnerStopRequestV1Schema,
  CommandRunnerInteractionRequestV1Schema,
]).superRefine((request, context) => {
  if (request.kind !== 'command_runner_start' || !request.direct_raw_output) return;
  if (request.direct_raw_output.mode !== request.launch.mode) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['direct_raw_output', 'mode'],
      message: 'direct raw output mode must match the command launch mode',
    });
  }
});
export type CommandRunnerRequestV1 = z.infer<typeof CommandRunnerRequestV1Schema>;

const CommandRunnerStartedEventV1Schema = z.object({
  protocol_version: z.literal(COMMAND_RUNTIME_PROTOCOL_VERSION),
  kind: z.literal('command_runner_started'),
  identity: CommandExecutionIdentitySchema,
  started_at_ms: NonNegativeIntegerSchema.safe(),
}).strict();

const CommandRunnerOutputEventV1Schema = z.object({
  protocol_version: z.literal(COMMAND_RUNTIME_PROTOCOL_VERSION),
  kind: z.literal('command_runner_output'),
  identity: CommandExecutionIdentitySchema,
  channel: CommandPipeOutputChannelSchema,
  sequence: CommandOutputSequenceSchema,
  bytes: CommandOutputBytesSchema,
}).strict();

/** 旧 pipe frame 保持原样；PTY 使用独立 kind，不能把 terminal 混进 stdout/stderr。 */
const CommandRunnerPtyOutputEventV1Schema = z.object({
  protocol_version: z.literal(COMMAND_RUNTIME_PROTOCOL_VERSION),
  kind: z.literal('command_runner_pty_output'),
  identity: CommandExecutionIdentitySchema,
  channel: CommandPtyOutputChannelSchema,
  sequence: CommandOutputSequenceSchema,
  bytes: CommandOutputBytesSchema,
}).strict();

/**
 * 直写模式切换为 raw_spill_only 后，runner 按节流窗口报告已落盘的单调字节偏移，
 * 让宿主在不经 IPC 传输大块原始字节的前提下异步尾随读取并持续更新实时 observation。
 */
export const CommandRunnerRawProgressEventV1Schema = z.object({
  protocol_version: z.literal(COMMAND_RUNTIME_PROTOCOL_VERSION),
  kind: z.literal('command_runner_raw_progress'),
  identity: CommandExecutionIdentitySchema,
  channel: CommandPipeOutputChannelSchema,
  persisted_bytes: NonNegativeByteCountSchema.refine(
    value => value > 0,
    'raw progress persisted_bytes must be positive',
  ),
}).strict();
export type CommandRunnerRawProgressEventV1 = z.infer<
  typeof CommandRunnerRawProgressEventV1Schema
>;

const CommandRunnerOutputStreamCompleteV1Schema = z.object({
  source_completion: z.literal('complete'),
  next_sequence: CommandOutputSequenceSchema,
  observed_bytes: NonNegativeByteCountSchema,
  direct_raw_write: CommandRunnerDirectRawWriteV1Schema.optional(),
}).strict();

const CommandRunnerOutputStreamInterruptedV1Schema = z.object({
  source_completion: z.literal('interrupted'),
  next_sequence: CommandOutputSequenceSchema,
  observed_bytes: NonNegativeByteCountSchema,
  interruption_reason: CommandOutputInterruptionReasonSchema,
  direct_raw_write: CommandRunnerDirectRawWriteV1Schema.optional(),
}).strict();

export const CommandRunnerOutputStreamSettlementV1Schema = z.discriminatedUnion(
  'source_completion',
  [
    CommandRunnerOutputStreamCompleteV1Schema,
    CommandRunnerOutputStreamInterruptedV1Schema,
  ],
);
export type CommandRunnerOutputStreamSettlementV1 = z.infer<
  typeof CommandRunnerOutputStreamSettlementV1Schema
>;

export const CommandRunnerPipeOutputSettlementV1Schema = z.object({
  mode: z.literal('pipe'),
  stdout: CommandRunnerOutputStreamSettlementV1Schema,
  stderr: CommandRunnerOutputStreamSettlementV1Schema,
}).strict();
export type CommandRunnerPipeOutputSettlementV1 = z.infer<
  typeof CommandRunnerPipeOutputSettlementV1Schema
>;

export const CommandRunnerPtyOutputSettlementV1Schema = z.object({
  mode: z.literal('pty'),
  terminal: CommandRunnerOutputStreamSettlementV1Schema,
}).strict();
export type CommandRunnerPtyOutputSettlementV1 = z.infer<
  typeof CommandRunnerPtyOutputSettlementV1Schema
>;

export const CommandRunnerOutputSettlementV1Schema = z.discriminatedUnion('mode', [
  CommandRunnerPipeOutputSettlementV1Schema,
  CommandRunnerPtyOutputSettlementV1Schema,
]);
export type CommandRunnerOutputSettlementV1 = z.infer<
  typeof CommandRunnerOutputSettlementV1Schema
>;

const CommandRunnerInteractionAcceptedV1Schema = z.object({
  status: z.literal('accepted'),
}).strict();

const CommandRunnerInteractionRejectedV1Schema = z.object({
  status: z.literal('rejected'),
  code: ProcessInteractionRejectionCodeSchema,
}).strict();

export const CommandRunnerInteractionResultV1Schema = z.discriminatedUnion('status', [
  CommandRunnerInteractionAcceptedV1Schema,
  CommandRunnerInteractionRejectedV1Schema,
]);
export type CommandRunnerInteractionResultV1 = z.infer<
  typeof CommandRunnerInteractionResultV1Schema
>;

const CommandRunnerInteractionResultEventV1Schema = z.object({
  protocol_version: z.literal(COMMAND_RUNTIME_PROTOCOL_VERSION),
  kind: z.literal('command_runner_interaction_result'),
  identity: CommandExecutionIdentitySchema,
  interaction_id: CommandRunnerInteractionIdSchema,
  result: CommandRunnerInteractionResultV1Schema,
}).strict();

const CommandRunnerTerminalEventV1Schema = z.object({
  protocol_version: z.literal(COMMAND_RUNTIME_PROTOCOL_VERSION),
  kind: z.literal('command_runner_terminal'),
  terminal: CommandExecutionTerminalV1Schema,
  output_sources: CommandRunnerOutputSettlementV1Schema.optional(),
}).strict();

/** disposable runner 一次只服务一条 execution；所有事件必须回显 host 冻结的完整 identity。 */
export const CommandRunnerEventV1Schema = z.discriminatedUnion('kind', [
  CommandRunnerStartedEventV1Schema,
  CommandRunnerOutputEventV1Schema,
  CommandRunnerPtyOutputEventV1Schema,
  CommandRunnerRawProgressEventV1Schema,
  CommandRunnerInteractionResultEventV1Schema,
  CommandRunnerTerminalEventV1Schema,
]).superRefine((event, context) => {
  if (event.kind !== 'command_runner_terminal') return;
  // process_exit 表达“能否观察根进程终态”，output_drain 才表达 pipe observer
  // 是否真正开始。启动回滚可能已经创建进程、却尚未把输出源交给 runner；两者不能混用。
  if (event.terminal.output_drain.status === 'not_started') {
    if (event.output_sources) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['output_sources'],
        message: 'a runner terminal without output observation cannot report output sources',
      });
    }
    return;
  }
  if (!event.output_sources) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['output_sources'],
      message: 'a started runner terminal must report both output sources',
    });
    return;
  }
  const sources = event.output_sources.mode === 'pipe'
    ? [event.output_sources.stdout, event.output_sources.stderr]
    : [event.output_sources.terminal];
  if (event.output_sources.mode === 'pty') {
    if (event.output_sources.terminal.direct_raw_write !== undefined) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['output_sources', 'terminal', 'direct_raw_write'],
        message: 'PTY output settlement does not support direct_raw_write',
      });
    }
  } else {
    const stdoutDirect = event.output_sources.stdout.direct_raw_write;
    const stderrDirect = event.output_sources.stderr.direct_raw_write;
    if (Boolean(stdoutDirect) !== Boolean(stderrDirect)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['output_sources'],
        message: 'pipe output sources must both report direct_raw_write or both omit it',
      });
    }
    for (const [channel, source] of [
      ['stdout', event.output_sources.stdout],
      ['stderr', event.output_sources.stderr],
    ] as const) {
      const directWrite = source.direct_raw_write;
      if (!directWrite) continue;
      if (directWrite.inline_delivered_bytes > source.observed_bytes) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['output_sources', channel, 'direct_raw_write', 'inline_delivered_bytes'],
          message: 'inline_delivered_bytes cannot exceed observed_bytes',
        });
      }
      if (
        (directWrite.inline_delivered_bytes === 0) !== (source.next_sequence === 0)
        || directWrite.inline_delivered_bytes < source.next_sequence
        || Math.ceil(directWrite.inline_delivered_bytes / MAX_COMMAND_OUTPUT_EVENT_BYTES)
          > source.next_sequence
      ) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['output_sources', channel, 'direct_raw_write', 'inline_delivered_bytes'],
          message: 'inline_delivered_bytes must be consistent with next_sequence chunk bounds',
        });
      }
      if (directWrite.persisted_bytes > source.observed_bytes) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['output_sources', channel, 'direct_raw_write', 'persisted_bytes'],
          message: 'persisted_bytes cannot exceed observed_bytes',
        });
      }
      if (
        directWrite.status === 'persisted'
        && directWrite.persisted_bytes !== source.observed_bytes
      ) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['output_sources', channel, 'direct_raw_write', 'persisted_bytes'],
          message: 'persisted direct_raw_write must persist every observed byte',
        });
      }
    }
  }
  const allComplete = sources.every(source => source.source_completion === 'complete');
  if (event.terminal.output_drain.status === 'complete' && !allComplete) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['terminal', 'output_drain'],
      message: event.output_sources.mode === 'pipe'
        ? 'complete output drain requires both runner output sources to be complete'
        : 'complete output drain requires the terminal output source to be complete',
    });
  }
  if (event.terminal.output_drain.status === 'failed') {
    const failureReason = event.terminal.output_drain.reason;
    if (allComplete) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['output_sources'],
        message: 'failed output drain requires at least one interrupted runner output source',
      });
    }
    if (!sources.some(source => (
      source.source_completion === 'interrupted'
      && source.interruption_reason === failureReason
    ))) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['terminal', 'output_drain', 'reason'],
        message: 'output drain failure reason must match an interrupted runner output source',
      });
    }
  }
});
export type CommandRunnerEventV1 = z.infer<typeof CommandRunnerEventV1Schema>;

export function parseCommandRunnerRequest(value: unknown): CommandRunnerRequestV1 {
  return CommandRunnerRequestV1Schema.parse(value);
}

export function parseCommandRunnerEvent(value: unknown): CommandRunnerEventV1 {
  return CommandRunnerEventV1Schema.parse(value);
}

function isValidCommandOutputSequence(value: number): value is CommandOutputSequence {
  return Number.isSafeInteger(value) && value >= 0;
}

function isValidCommandOutputBytes(value: Uint8Array): value is CommandOutputBytes {
  return value instanceof Uint8Array
    && value.byteLength > 0
    && value.byteLength <= MAX_COMMAND_OUTPUT_EVENT_BYTES;
}

/**
 * 在同一可信域（runner 进程内）构造已验证的输出帧，避免在每个输出 chunk 热路径上
 * 重复执行完整 Zod identity / discriminated-union 解析。调用方必须传入已通过
 * CommandRunnerStartRequest 校验的 identity。
 */
export function createCommandRunnerPipeOutputEvent(input: {
  readonly identity: CommandExecutionIdentity;
  readonly channel: CommandPipeOutputChannel;
  readonly sequence: number;
  readonly bytes: Uint8Array;
}): Extract<CommandRunnerEventV1, { readonly kind: 'command_runner_output' }> {
  if (!isValidCommandOutputSequence(input.sequence)) {
    throw new Error('command runner output sequence must be a non-negative safe integer');
  }
  if (!isValidCommandOutputBytes(input.bytes)) {
    throw new Error(
      `command output must be a non-empty Uint8Array no larger than ${MAX_COMMAND_OUTPUT_EVENT_BYTES} bytes`,
    );
  }
  return {
    protocol_version: COMMAND_RUNTIME_PROTOCOL_VERSION,
    kind: 'command_runner_output',
    identity: input.identity,
    channel: input.channel,
    sequence: input.sequence,
    bytes: input.bytes,
  };
}

export function createCommandRunnerPtyOutputEvent(input: {
  readonly identity: CommandExecutionIdentity;
  readonly sequence: number;
  readonly bytes: Uint8Array;
}): Extract<CommandRunnerEventV1, { readonly kind: 'command_runner_pty_output' }> {
  if (!isValidCommandOutputSequence(input.sequence)) {
    throw new Error('command runner PTY output sequence must be a non-negative safe integer');
  }
  if (!isValidCommandOutputBytes(input.bytes)) {
    throw new Error(
      `command output must be a non-empty Uint8Array no larger than ${MAX_COMMAND_OUTPUT_EVENT_BYTES} bytes`,
    );
  }
  return {
    protocol_version: COMMAND_RUNTIME_PROTOCOL_VERSION,
    kind: 'command_runner_pty_output',
    identity: input.identity,
    channel: 'terminal',
    sequence: input.sequence,
    bytes: input.bytes,
  };
}

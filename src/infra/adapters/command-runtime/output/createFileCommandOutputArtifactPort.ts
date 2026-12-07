import { createHash, type Hash } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

import {
  CommandOutputArtifactFailureSchema,
  CommandOutputArtifactManifestSchema,
  CommandOutputArtifactOwnerSchema,
  CommandOutputBytesSchema,
  CommandOutputSequenceSchema,
  CommandOutputSourceCompletionSchema,
  type CommandOutputArtifactChunk,
  type CommandOutputArtifactDirectPipeProgressNotification,
  type CommandOutputArtifactDirectPipeWriteTargets,
  type CommandOutputArtifactFailure,
  type CommandOutputArtifactFinalizeDirectPipeRequest,
  type CommandOutputArtifactFinalizeRequest,
  type CommandOutputArtifactManifest,
  type CommandOutputArtifactOpenRequest,
  type CommandOutputSourceCompletion,
  type CommandOutputStreamSummary,
  type PipeCommandOutputArtifactChunk,
} from '../../../../domains/commands/definitions/commandOutputArtifact';
import type {
  CommandOutputArtifactAppendResult,
  CommandOutputArtifactDiscardResult,
  CommandOutputArtifactFinalizationResult,
} from '../../../../domains/commands/definitions/commandOutputArtifact';
import type {
  CommandOutputArtifactOpenResult,
  CommandOutputArtifactPort,
  CommandOutputArtifactWriter,
} from '../../../../domains/commands/ports/commandOutputArtifactPort';
import {
  DEFAULT_COMMAND_OUTPUT_ARTIFACT_WRITER_LIMITS,
  validateCommandOutputArtifactWriterLimits,
  type CommandOutputArtifactWriterLimits,
} from './definitions/commandOutputArtifactWriterLimits';
import type {
  CommandOutputArtifactFileOperations,
  CommandOutputArtifactWritableFile,
} from './definitions/commandOutputArtifactFileOperations';
import { deriveCommandOutputArtifactRelativePaths } from './functions/deriveCommandOutputArtifactRelativePaths';
import { publishCommandOutputArtifactManifest } from './functions/publishCommandOutputArtifactManifest';
import {
  settleDirectPipeArtifactStream,
  type ResolvedDirectPipeFileOperations,
} from './functions/settleDirectPipeArtifactStream';
import { writeCommandOutputArtifactFileFully } from './functions/writeCommandOutputArtifactFileFully';

export type {
  CommandOutputArtifactFileOperations,
  CommandOutputArtifactFileStat,
  CommandOutputArtifactReadableFile,
  CommandOutputArtifactWritableFile,
} from './definitions/commandOutputArtifactFileOperations';

type OutputChannel = 'stdout' | 'stderr' | 'terminal';

/** 直写模式下用于失联或兼容旧 runner 桩的每流有界 inline 兜底缓存上限。 */
const MAX_DIRECT_INLINE_FALLBACK_BYTES = 512 * 1024;
const DIRECT_LIVE_TAIL_CHUNK_BYTES = 64 * 1024;

type ResolvedCommandOutputArtifactFileOperations =
  CommandOutputArtifactFileOperations & ResolvedDirectPipeFileOperations;

interface StreamState {
  readonly channel: OutputChannel;
  readonly fileName: 'stdout.bin' | 'stderr.bin' | 'terminal.bin';
  readonly filePath: string;
  readonly file: CommandOutputArtifactWritableFile;
  fileClosed: boolean;
  readonly hash: Hash;
  expectedSequence: number;
  observedBytes: number;
  persistedBytes: number;
  firstFailure?: CommandOutputArtifactFailure;
  readonly directInlineFallbackChunks: Uint8Array[];
  directInlineFallbackBytes: number;
  directInlineFallbackOverflowed: boolean;
  directLiveTailInitialized: boolean;
  directInlineDigest?: string;
  directLiveHashedBytes: number;
  directLiveTargetBytes: number;
  directLiveOnSpilledChunk?: (bytes: Uint8Array) => Promise<void> | void;
  directLiveTailAbort: boolean;
  directLiveTailPromise?: Promise<void>;
}

interface PendingWrite {
  readonly stream: StreamState;
  readonly bytes: Uint8Array;
}

type CommandOutputArtifactFailureCause = Omit<
  CommandOutputArtifactFailure,
  'last_persisted_offset'
>;

function createNodeFileOperations(): ResolvedCommandOutputArtifactFileOperations {
  return {
    async ensureDirectory(directoryPath) {
      await fsp.mkdir(directoryPath, { recursive: true });
    },
    async createDirectory(directoryPath) {
      await fsp.mkdir(directoryPath);
    },
    async openExclusive(filePath) {
      const handle = await fsp.open(filePath, 'wx');
      return {
        async write(bytes, offset, length, position) {
          const result = await handle.write(bytes, offset, length, position);
          return { bytesWritten: result.bytesWritten };
        },
        async close() {
          await handle.close();
        },
      };
    },
    async rename(sourcePath, destinationPath) {
      await fsp.rename(sourcePath, destinationPath);
    },
    async removeFile(filePath) {
      await fsp.unlink(filePath);
    },
    async removeDirectory(directoryPath) {
      await fsp.rm(directoryPath, { recursive: true, force: true });
    },
    async lstatFile(filePath) {
      const stat = await fsp.lstat(filePath);
      return {
        size: stat.size,
        isFile: stat.isFile(),
        isSymbolicLink: stat.isSymbolicLink(),
      };
    },
    async openReadOnly(filePath) {
      const flags = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0);
      const handle = await fsp.open(filePath, flags);
      try {
        const stat = await handle.stat();
        if (!stat.isFile()) {
          throw Object.assign(
            new Error('command output artifact file is not a regular file'),
            { code: 'EISDIR' },
          );
        }
      } catch (error: unknown) {
        await handle.close().catch(() => undefined);
        throw error;
      }
      return {
        async read(buffer, offset, length, position) {
          const result = await handle.read(buffer, offset, length, position);
          return { bytesRead: result.bytesRead };
        },
        async close() {
          await handle.close();
        },
      };
    },
    async openExistingForWrite(filePath) {
      const flags = fsConstants.O_WRONLY | (fsConstants.O_NOFOLLOW ?? 0);
      const handle = await fsp.open(filePath, flags);
      try {
        const stat = await handle.stat();
        if (!stat.isFile()) {
          throw Object.assign(
            new Error('command output artifact file is not a regular file'),
            { code: 'EISDIR' },
          );
        }
      } catch (error: unknown) {
        await handle.close().catch(() => undefined);
        throw error;
      }
      return {
        async write(bytes, offset, length, position) {
          const result = await handle.write(bytes, offset, length, position);
          return { bytesWritten: result.bytesWritten };
        },
        async close() {
          await handle.close();
        },
      };
    },
  };
}

function readNodeErrorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) {
    return undefined;
  }
  return typeof error.code === 'string' ? error.code : undefined;
}

export function classifyCommandOutputArtifactStorageError(
  error: unknown,
): CommandOutputArtifactFailure['code'] {
  switch (readNodeErrorCode(error)) {
    case 'ENOSPC':
      return 'storage_full';
    case 'EDQUOT':
      return 'quota_exceeded';
    case 'EACCES':
    case 'EPERM':
    case 'EROFS':
      return 'permission_denied';
    case 'ENOENT':
    case 'ENOTDIR':
    case 'EISDIR':
    case 'ENAMETOOLONG':
    case 'ELOOP':
    case 'EEXIST':
      return 'path_unavailable';
    default:
      return 'io_failure';
  }
}

function assertTimestamp(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${name} must be a non-negative safe integer`);
  }
  return value;
}

function createFailure(input: {
  readonly error: unknown;
  readonly stage: CommandOutputArtifactFailure['stage'];
  readonly occurredAtMs: number;
  readonly lastPersistedOffset: number;
}): CommandOutputArtifactFailure {
  return CommandOutputArtifactFailureSchema.parse({
    code: classifyCommandOutputArtifactStorageError(input.error),
    stage: input.stage,
    occurred_at_ms: assertTimestamp(input.occurredAtMs, 'occurredAtMs'),
    last_persisted_offset: input.lastPersistedOffset,
  });
}

function createFailureCause(input: {
  readonly error: unknown;
  readonly stage: CommandOutputArtifactFailure['stage'];
  readonly occurredAtMs: number;
}): CommandOutputArtifactFailureCause {
  return {
    code: classifyCommandOutputArtifactStorageError(input.error),
    stage: input.stage,
    occurred_at_ms: assertTimestamp(input.occurredAtMs, 'occurredAtMs'),
  };
}

function materializeFailure(
  cause: CommandOutputArtifactFailureCause,
  lastPersistedOffset: number,
): CommandOutputArtifactFailure {
  return CommandOutputArtifactFailureSchema.parse({
    ...cause,
    last_persisted_offset: lastPersistedOffset,
  });
}

function validateFinalizeRequest(
  request: CommandOutputArtifactFinalizeRequest,
): CommandOutputArtifactFinalizeRequest {
  const sealedAtMs = assertTimestamp(request.sealedAtMs, 'sealedAtMs');
  const retentionUntilMs = assertTimestamp(request.retentionUntilMs, 'retentionUntilMs');
  if (retentionUntilMs <= sealedAtMs) {
    throw new Error('retentionUntilMs must be greater than sealedAtMs');
  }
  if (request.source.mode === 'pipe') {
    return {
      sealedAtMs,
      retentionUntilMs,
      source: {
        mode: 'pipe',
        stdout: CommandOutputSourceCompletionSchema.parse(request.source.stdout),
        stderr: CommandOutputSourceCompletionSchema.parse(request.source.stderr),
      },
    };
  }
  return {
    sealedAtMs,
    retentionUntilMs,
    source: {
      mode: 'pty',
      terminal: CommandOutputSourceCompletionSchema.parse(request.source.terminal),
    },
  };
}

function requirePipeSource(
  request: CommandOutputArtifactFinalizeRequest,
): Extract<CommandOutputArtifactFinalizeRequest, { readonly source: { readonly mode: 'pipe' } }>['source'] {
  if (request.source.mode !== 'pipe') {
    throw new Error('command output finalize mode mismatch: expected pipe, received pty');
  }
  return request.source;
}

function requirePtySource(
  request: CommandOutputArtifactFinalizeRequest,
): Extract<CommandOutputArtifactFinalizeRequest, { readonly source: { readonly mode: 'pty' } }>['source'] {
  if (request.source.mode !== 'pty') {
    throw new Error('command output finalize mode mismatch: expected pty, received pipe');
  }
  return request.source;
}

function channelForFileName(
  fileName: StreamState['fileName'],
): OutputChannel {
  switch (fileName) {
    case 'stdout.bin':
      return 'stdout';
    case 'stderr.bin':
      return 'stderr';
    case 'terminal.bin':
      return 'terminal';
  }
}

function findStream(
  streams: readonly StreamState[],
  channel: OutputChannel,
): StreamState | undefined {
  return streams.find(stream => stream.channel === channel);
}

function validateChunk(
  mode: CommandOutputArtifactOpenRequest['mode'],
  streams: readonly StreamState[],
  chunk: CommandOutputArtifactChunk,
): StreamState {
  if (chunk.mode !== mode) {
    throw new Error(`command output mode mismatch: expected ${mode}, received ${chunk.mode}`);
  }
  CommandOutputBytesSchema.parse(chunk.bytes);
  const sequence = CommandOutputSequenceSchema.parse(chunk.sequence);
  const stream = findStream(streams, chunk.channel);
  if (!stream) {
    throw new Error(`command output channel ${chunk.channel} is unavailable in ${mode} mode`);
  }
  if (sequence !== stream.expectedSequence) {
    throw new Error(
      `command output sequence mismatch for ${chunk.channel}: `
      + `expected ${stream.expectedSequence}, received ${sequence}`,
    );
  }
  return stream;
}

function markStreamFailure(
  stream: StreamState,
  failure: CommandOutputArtifactFailure,
): void {
  if (stream.firstFailure) {
    return;
  }
  stream.firstFailure = CommandOutputArtifactFailureSchema.parse({
    ...failure,
    last_persisted_offset: stream.persistedBytes,
  });
}

function buildStreamSummary(
  stream: StreamState,
  sourceCompletion: CommandOutputSourceCompletion,
): CommandOutputStreamSummary {
  if (stream.firstFailure) {
    return {
      status: 'incomplete',
      source_completion: sourceCompletion,
      observed_bytes: stream.observedBytes,
      persisted_bytes: stream.persistedBytes,
      last_persisted_offset: stream.persistedBytes,
      first_error: stream.firstFailure,
    };
  }
  if (stream.persistedBytes !== stream.observedBytes) {
    throw new Error(`command output stream ${stream.channel} lost bytes without a storage failure`);
  }
  if (sourceCompletion === 'interrupted') {
    return {
      status: 'incomplete',
      source_completion: 'interrupted',
      observed_bytes: stream.observedBytes,
      persisted_bytes: stream.persistedBytes,
      last_persisted_offset: stream.persistedBytes,
      sha256: stream.hash.digest('hex'),
    };
  }
  return {
    status: 'complete',
    source_completion: 'complete',
    observed_bytes: stream.observedBytes,
    persisted_bytes: stream.persistedBytes,
    last_persisted_offset: stream.persistedBytes,
    sha256: stream.hash.digest('hex'),
  };
}

class FileCommandOutputArtifactWriter implements CommandOutputArtifactWriter {
  readonly owner;
  readonly mode;

  private readonly queue: PendingWrite[] = [];
  private readonly affectedChannels = new Set<OutputChannel>();
  private pendingEvents = 0;
  private pendingBytes = 0;
  private pumpPromise?: Promise<void>;
  private firstWriteFailureCause?: CommandOutputArtifactFailureCause;
  private storageIoStopped = false;
  private outputObserved = false;
  private directPipeTargets?: CommandOutputArtifactDirectPipeWriteTargets;
  private terminalAction?: 'finalize' | 'discard';

  constructor(
    request: CommandOutputArtifactOpenRequest,
    private readonly streams: readonly StreamState[],
    private readonly executionDirectory: string,
    private readonly manifestFileName: string,
    private readonly operations: ResolvedCommandOutputArtifactFileOperations,
    private readonly now: () => number,
    private readonly limits: CommandOutputArtifactWriterLimits,
  ) {
    this.owner = request.owner;
    this.mode = request.mode;
  }

  async prepareDirectPipeWriteTargets(): Promise<
    CommandOutputArtifactDirectPipeWriteTargets | undefined
  > {
    if (this.mode !== 'pipe') return undefined;
    if (this.terminalAction) {
      throw new Error(`command output artifact writer already started ${this.terminalAction}`);
    }
    if (this.outputObserved) {
      throw new Error('command output artifact already observed output');
    }
    if (this.directPipeTargets) return this.directPipeTargets;

    // 宿主在 open() 时已独占创建 stdout.bin/stderr.bin；移交路径给 runner 前先关闭宿主句柄，
    // 既避免保留闲置 fd，也防止 Windows 上因共享锁冲突导致 runner 无法打开写入。
    const closeResults = await Promise.allSettled(
      this.streams.map(async stream => {
        if (stream.fileClosed) return;
        stream.fileClosed = true;
        await stream.file.close();
      }),
    );
    const closeFailure = closeResults.find(
      (result): result is PromiseRejectedResult => result.status === 'rejected',
    );
    if (closeFailure) {
      this.firstWriteFailureCause ??= createFailureCause({
        error: closeFailure.reason,
        stage: 'open',
        occurredAtMs: this.now(),
      });
      this.storageIoStopped = true;
      return undefined;
    }

    const stdout = this.requireStream('stdout');
    const stderr = this.requireStream('stderr');
    this.directPipeTargets = Object.freeze({
      stdoutPath: stdout.filePath,
      stderrPath: stderr.filePath,
    });
    return this.directPipeTargets;
  }

  observeDirectPipeInlineChunk(chunk: PipeCommandOutputArtifactChunk): void {
    if (this.terminalAction) {
      throw new Error(`command output artifact writer already started ${this.terminalAction}`);
    }
    if (!this.directPipeTargets) {
      throw new Error('direct pipe write targets have not been prepared');
    }
    const stream = validateChunk(this.mode, this.streams, chunk);
    if (stream.directLiveTailInitialized) {
      throw new Error(`cannot observe inline chunk on ${chunk.channel} after direct pipe live tail started`);
    }
    this.outputObserved = true;
    stream.expectedSequence += 1;
    stream.observedBytes += chunk.bytes.byteLength;
    stream.hash.update(chunk.bytes);
    if (
      !stream.directInlineFallbackOverflowed
      && stream.directInlineFallbackBytes + chunk.bytes.byteLength
        <= MAX_DIRECT_INLINE_FALLBACK_BYTES
    ) {
      stream.directInlineFallbackChunks.push(Uint8Array.from(chunk.bytes));
      stream.directInlineFallbackBytes += chunk.bytes.byteLength;
    } else {
      stream.directInlineFallbackOverflowed = true;
      stream.directInlineFallbackChunks.length = 0;
      stream.directInlineFallbackBytes = 0;
    }
  }

  notifyDirectPipeProgress(
    notification: CommandOutputArtifactDirectPipeProgressNotification,
  ): void {
    if (this.terminalAction || !this.directPipeTargets) return;
    const stream = this.requireStream(notification.channel);
    if (
      !Number.isSafeInteger(notification.persistedBytes)
      || notification.persistedBytes <= stream.observedBytes
    ) {
      return;
    }
    this.outputObserved = true;
    if (!stream.directLiveTailInitialized) {
      stream.directLiveTailInitialized = true;
      // 保留 `[0 .. inlineBytes)` 的摘要快照，供 runtime_lost 路径快速核验盘面前缀且免重读已尾随区间。
      stream.directInlineDigest = stream.hash.copy().digest('hex');
      stream.directLiveHashedBytes = stream.observedBytes;
    }
    stream.directLiveOnSpilledChunk = notification.onSpilledChunk;
    if (notification.persistedBytes > stream.directLiveTargetBytes) {
      stream.directLiveTargetBytes = notification.persistedBytes;
    }
    this.scheduleDirectLiveTail(stream);
  }

  append(chunk: CommandOutputArtifactChunk): CommandOutputArtifactAppendResult {
    if (this.terminalAction) {
      throw new Error(`command output artifact writer already started ${this.terminalAction}`);
    }
    if (this.directPipeTargets) {
      throw new Error('cannot call append after preparing direct pipe write targets');
    }
    const stream = validateChunk(this.mode, this.streams, chunk);
    this.outputObserved = true;
    stream.expectedSequence += 1;
    stream.observedBytes += chunk.bytes.byteLength;

    if (this.firstWriteFailureCause) {
      this.affectedChannels.add(stream.channel);
      return {
        status: 'disabled',
        firstFailureCode: this.firstWriteFailureCause.code,
      };
    }

    if (!this.fits(chunk.bytes.byteLength)) {
      this.firstWriteFailureCause = {
        code: 'sink_overloaded',
        stage: 'append',
        occurred_at_ms: assertTimestamp(this.now(), 'now()'),
      };
      this.affectedChannels.add(stream.channel);
      return { status: 'disabled', firstFailureCode: 'sink_overloaded' };
    }

    // Node Buffer 常被复用，subarray 也可能暗中保留巨大 backing store；准入时复制为精确所有权。
    const ownedBytes = Uint8Array.from(chunk.bytes);
    this.queue.push({ stream, bytes: ownedBytes });
    this.pendingEvents += 1;
    this.pendingBytes += ownedBytes.byteLength;
    this.schedulePump();
    return { status: 'accepted' };
  }

  async discardBeforeSourceStart(): Promise<CommandOutputArtifactDiscardResult> {
    if (this.terminalAction) {
      throw new Error(`command output artifact writer already started ${this.terminalAction}`);
    }
    if (this.outputObserved) {
      throw new Error('command output artifact already observed output');
    }

    // 先封住 writer 再执行任何 await，确保迟到 output 不能在关闭文件与删目录之间进入。
    this.terminalAction = 'discard';
    const closeResults = await Promise.allSettled(
      this.streams.map(async stream => {
        if (stream.fileClosed) return;
        stream.fileClosed = true;
        await stream.file.close();
      }),
    );
    const closeFailure = closeResults.find(
      (result): result is PromiseRejectedResult => result.status === 'rejected',
    );
    // macOS 可以删除仍被打开的文件而 Windows 通常拒绝；关闭失败时保留目录，确保两端事实一致。
    if (closeFailure) {
      return {
        status: 'discard_failed',
        failure: createFailure({
          error: closeFailure.reason,
          stage: 'discard',
          occurredAtMs: this.now(),
          lastPersistedOffset: 0,
        }),
      };
    }

    try {
      await this.operations.removeDirectory(this.executionDirectory);
    } catch (error: unknown) {
      return {
        status: 'discard_failed',
        failure: createFailure({
          error,
          stage: 'discard',
          occurredAtMs: this.now(),
          lastPersistedOffset: 0,
        }),
      };
    }
    return { status: 'discarded' };
  }

  async finalizeDirectPipeWrite(
    rawRequest: CommandOutputArtifactFinalizeDirectPipeRequest,
  ): Promise<CommandOutputArtifactFinalizationResult> {
    if (this.terminalAction) {
      throw new Error(`command output artifact writer already started ${this.terminalAction}`);
    }
    if (this.mode !== 'pipe') {
      throw new Error('command output direct finalize mode mismatch: expected pipe');
    }
    if (!this.directPipeTargets) {
      throw new Error('direct pipe write targets have not been prepared');
    }
    const sealedAtMs = assertTimestamp(rawRequest.sealedAtMs, 'sealedAtMs');
    const retentionUntilMs = assertTimestamp(rawRequest.retentionUntilMs, 'retentionUntilMs');
    if (retentionUntilMs <= sealedAtMs) {
      throw new Error('retentionUntilMs must be greater than sealedAtMs');
    }
    const stdoutSourceCompletion = CommandOutputSourceCompletionSchema.parse(
      rawRequest.stdout.sourceCompletion,
    );
    const stderrSourceCompletion = CommandOutputSourceCompletionSchema.parse(
      rawRequest.stderr.sourceCompletion,
    );
    this.terminalAction = 'finalize';

    const stdoutStream = this.requireStream('stdout');
    const stderrStream = this.requireStream('stderr');
    stdoutStream.directLiveTailAbort = true;
    stderrStream.directLiveTailAbort = true;
    await Promise.all([
      stdoutStream.directLiveTailPromise,
      stderrStream.directLiveTailPromise,
    ]);

    const stdoutFallback = stdoutStream.directInlineFallbackChunks.splice(0);
    const stderrFallback = stderrStream.directInlineFallbackChunks.splice(0);
    const hasStdoutFallback = !stdoutStream.directInlineFallbackOverflowed
      && stdoutStream.directInlineFallbackBytes === stdoutStream.observedBytes;
    const hasStderrFallback = !stderrStream.directInlineFallbackOverflowed
      && stderrStream.directInlineFallbackBytes === stderrStream.observedBytes;
    const stdoutProjectedBytes = stdoutStream.directLiveTailInitialized
      ? stdoutStream.directLiveHashedBytes
      : stdoutStream.observedBytes;
    const stderrProjectedBytes = stderrStream.directLiveTailInitialized
      ? stderrStream.directLiveHashedBytes
      : stderrStream.observedBytes;

    const [stdoutResult, stderrResult] = await Promise.all([
      settleDirectPipeArtifactStream({
        filePath: stdoutStream.filePath,
        inlineBytes: stdoutStream.observedBytes,
        alreadyProjectedBytes: stdoutProjectedBytes,
        ...(stdoutStream.directInlineDigest !== undefined
          ? { inlineDigest: stdoutStream.directInlineDigest }
          : {}),
        inlineHash: stdoutStream.hash,
        fallbackChunks: stdoutFallback,
        hasFullInlineFallback: hasStdoutFallback,
        streamInput: {
          ...rawRequest.stdout,
          sourceCompletion: stdoutSourceCompletion,
        },
        operations: this.operations,
        now: this.now,
        classifyError: classifyCommandOutputArtifactStorageError,
      }),
      settleDirectPipeArtifactStream({
        filePath: stderrStream.filePath,
        inlineBytes: stderrStream.observedBytes,
        alreadyProjectedBytes: stderrProjectedBytes,
        ...(stderrStream.directInlineDigest !== undefined
          ? { inlineDigest: stderrStream.directInlineDigest }
          : {}),
        inlineHash: stderrStream.hash,
        fallbackChunks: stderrFallback,
        hasFullInlineFallback: hasStderrFallback,
        streamInput: {
          ...rawRequest.stderr,
          sourceCompletion: stderrSourceCompletion,
        },
        operations: this.operations,
        now: this.now,
        classifyError: classifyCommandOutputArtifactStorageError,
      }),
    ]);

    const manifest = CommandOutputArtifactManifestSchema.parse({
      version: 1 as const,
      owner: this.owner,
      sealed_at_ms: sealedAtMs,
      retention_until_ms: retentionUntilMs,
      mode: 'pipe',
      stdout: stdoutResult.summary,
      stderr: stderrResult.summary,
    });

    rawRequest.onBeforePublishManifest?.({
      stdoutTextComplete: stdoutResult.textComplete,
      stderrTextComplete: stderrResult.textComplete,
    });

    try {
      await publishCommandOutputArtifactManifest({
        manifest,
        executionDirectory: this.executionDirectory,
        manifestFileName: this.manifestFileName,
        operations: this.operations,
      });
      return { status: 'manifest_persisted', manifest };
    } catch (error) {
      return {
        status: 'manifest_unavailable',
        manifest,
        failure: createFailure({
          error,
          stage: 'finalize',
          occurredAtMs: this.now(),
          lastPersistedOffset: 0,
        }),
      };
    }
  }

  async finalize(
    rawRequest: CommandOutputArtifactFinalizeRequest,
  ): Promise<CommandOutputArtifactFinalizationResult> {
    if (this.terminalAction) {
      throw new Error(`command output artifact writer already started ${this.terminalAction}`);
    }
    if (this.directPipeTargets) {
      throw new Error('direct pipe write requires finalizeDirectPipeWrite');
    }
    const request = validateFinalizeRequest(rawRequest);
    const source = this.mode === 'pipe'
      ? requirePipeSource(request)
      : requirePtySource(request);
    this.terminalAction = 'finalize';
    this.schedulePump();
    await this.pumpPromise;

    if (this.firstWriteFailureCause) {
      for (const channel of this.affectedChannels) {
        const stream = this.requireStream(channel);
        markStreamFailure(
          stream,
          materializeFailure(this.firstWriteFailureCause, stream.persistedBytes),
        );
      }
    }

    // 持久性级别与 Workspace SQLite（WAL + synchronous = NORMAL）对齐：
    // 先关闭所有流句柄，再由 manifest-last 原子 rename 发布，保障进程崩溃一致而不做逐文件 F_FULLFSYNC。
    for (const stream of this.streams) {
      if (stream.fileClosed) continue;
      stream.fileClosed = true;
      try {
        await stream.file.close();
      } catch (error) {
        markStreamFailure(stream, createFailure({
          error,
          stage: 'finalize',
          occurredAtMs: this.now(),
          lastPersistedOffset: stream.persistedBytes,
        }));
      }
    }

    const base = {
      version: 1 as const,
      owner: this.owner,
      sealed_at_ms: request.sealedAtMs,
      retention_until_ms: request.retentionUntilMs,
    };
    let manifest: CommandOutputArtifactManifest;
    if (source.mode === 'pipe') {
      manifest = CommandOutputArtifactManifestSchema.parse({
        ...base,
        mode: 'pipe',
        stdout: buildStreamSummary(this.requireStream('stdout'), source.stdout),
        stderr: buildStreamSummary(this.requireStream('stderr'), source.stderr),
      });
    } else {
      manifest = CommandOutputArtifactManifestSchema.parse({
        ...base,
        mode: 'pty',
        terminal: buildStreamSummary(this.requireStream('terminal'), source.terminal),
      });
    }

    try {
      await publishCommandOutputArtifactManifest({
        manifest,
        executionDirectory: this.executionDirectory,
        manifestFileName: this.manifestFileName,
        operations: this.operations,
      });
      return { status: 'manifest_persisted', manifest };
    } catch (error) {
      return {
        status: 'manifest_unavailable',
        manifest,
        failure: createFailure({
          error,
          stage: 'finalize',
          occurredAtMs: this.now(),
          lastPersistedOffset: 0,
        }),
      };
    }
  }

  private scheduleDirectLiveTail(stream: StreamState): void {
    if (
      stream.directLiveTailPromise
      || stream.directLiveTailAbort
      || stream.directLiveHashedBytes >= stream.directLiveTargetBytes
    ) {
      return;
    }
    stream.directLiveTailPromise = Promise.resolve()
      .then(() => this.pumpDirectLiveTail(stream))
      .finally(() => {
        stream.directLiveTailPromise = undefined;
        if (
          !stream.directLiveTailAbort
          && stream.directLiveHashedBytes < stream.directLiveTargetBytes
        ) {
          this.scheduleDirectLiveTail(stream);
        }
      });
  }

  private async pumpDirectLiveTail(stream: StreamState): Promise<void> {
    let file: Awaited<ReturnType<ResolvedCommandOutputArtifactFileOperations['openReadOnly']>> | undefined;
    try {
      const stat = await this.operations.lstatFile(stream.filePath);
      if (!stat.isFile || stat.isSymbolicLink) {
        stream.directLiveTailAbort = true;
        return;
      }
      file = await this.operations.openReadOnly(stream.filePath);
      const buffer = Buffer.allocUnsafe(DIRECT_LIVE_TAIL_CHUNK_BYTES);
      while (
        !stream.directLiveTailAbort
        && stream.directLiveHashedBytes < stream.directLiveTargetBytes
      ) {
        const remaining = stream.directLiveTargetBytes - stream.directLiveHashedBytes;
        const requested = Math.min(buffer.byteLength, remaining);
        const result = await file.read(buffer, 0, requested, stream.directLiveHashedBytes);
        if (result.bytesRead <= 0) break;
        const slice = buffer.subarray(0, result.bytesRead);
        stream.hash.update(slice);
        stream.directLiveHashedBytes += result.bytesRead;
        const onSpilledChunk = stream.directLiveOnSpilledChunk;
        if (onSpilledChunk) {
          const copy = new Uint8Array(result.bytesRead);
          copy.set(slice);
          await onSpilledChunk(copy);
        }
      }
    } catch {
      // 运行期尾随读失败只停止增量预读；权威盘面核验与错误报告统一在 finalizeDirectPipeWrite 完成。
      stream.directLiveTailAbort = true;
    } finally {
      await file?.close().catch(() => undefined);
    }
  }

  private requireStream(channel: OutputChannel): StreamState {
    const stream = findStream(this.streams, channel);
    if (!stream) {
      throw new Error(`command output stream ${channel} is unavailable`);
    }
    return stream;
  }

  private fits(byteLength: number): boolean {
    return this.pendingEvents < this.limits.maxPendingEvents
      && byteLength <= this.limits.maxPendingBytes - this.pendingBytes;
  }

  private schedulePump(): void {
    if (this.pumpPromise || this.storageIoStopped || this.queue.length === 0) {
      return;
    }
    this.pumpPromise = Promise.resolve()
      .then(() => this.pump())
      .finally(() => {
        this.pumpPromise = undefined;
        if (this.queue.length > 0 && !this.storageIoStopped) {
          this.schedulePump();
        }
      });
  }

  private async pump(): Promise<void> {
    while (this.queue.length > 0 && !this.storageIoStopped) {
      const pending = this.queue.shift();
      if (!pending) break;
      try {
        await writeCommandOutputArtifactFileFully(
          pending.stream.file,
          pending.bytes,
          pending.stream.persistedBytes,
          persisted => {
            pending.stream.hash.update(persisted);
            pending.stream.persistedBytes += persisted.byteLength;
          },
        );
      } catch (error) {
        this.stopStorageIo(
          this.firstWriteFailureCause ?? createFailureCause({
            error,
            stage: 'append',
            occurredAtMs: this.now(),
          }),
          pending.stream.channel,
        );
      } finally {
        this.pendingEvents -= 1;
        this.pendingBytes -= pending.bytes.byteLength;
      }
    }
  }

  private stopStorageIo(
    cause: CommandOutputArtifactFailureCause,
    failingChannel: OutputChannel,
  ): void {
    this.firstWriteFailureCause ??= cause;
    this.storageIoStopped = true;
    this.affectedChannels.add(failingChannel);

    for (const pending of this.queue.splice(0)) {
      this.affectedChannels.add(pending.stream.channel);
      this.pendingEvents -= 1;
      this.pendingBytes -= pending.bytes.byteLength;
    }
  }
}

async function closeStreams(streams: readonly StreamState[]): Promise<void> {
  await Promise.all(streams.map(stream => stream.file.close().catch(() => undefined)));
}

export function createFileCommandOutputArtifactPort(input: {
  /** `<workspace>/Artifacts/v1/conversations`，由组合根显式注入。 */
  readonly storageRoot: string;
  readonly operations?: CommandOutputArtifactFileOperations;
  readonly now?: () => number;
  readonly writerLimits?: CommandOutputArtifactWriterLimits;
}): CommandOutputArtifactPort {
  if (!path.isAbsolute(input.storageRoot)) {
    throw new Error('command output artifact storageRoot must be absolute');
  }
  const storageRoot = path.resolve(input.storageRoot);
  const defaultOperations = createNodeFileOperations();
  const operations: ResolvedCommandOutputArtifactFileOperations = input.operations
    ? {
        ...input.operations,
        lstatFile: input.operations.lstatFile ?? defaultOperations.lstatFile,
        openReadOnly: input.operations.openReadOnly ?? defaultOperations.openReadOnly,
        openExistingForWrite:
          input.operations.openExistingForWrite ?? defaultOperations.openExistingForWrite,
      }
    : defaultOperations;
  const now = input.now ?? Date.now;
  const writerLimits = validateCommandOutputArtifactWriterLimits(
    input.writerLimits ?? DEFAULT_COMMAND_OUTPUT_ARTIFACT_WRITER_LIMITS,
  );

  return {
    async open(rawRequest): Promise<CommandOutputArtifactOpenResult> {
      const request: CommandOutputArtifactOpenRequest = {
        owner: CommandOutputArtifactOwnerSchema.parse(rawRequest.owner),
        mode: rawRequest.mode,
      };
      const relativePaths = deriveCommandOutputArtifactRelativePaths(
        request.owner,
        request.mode,
      );
      const executionDirectory = path.join(storageRoot, ...relativePaths.directorySegments);
      const parentDirectory = path.dirname(executionDirectory);
      const streams: StreamState[] = [];
      let ownsExecutionDirectory = false;
      try {
        await operations.ensureDirectory(parentDirectory);
        await operations.createDirectory(executionDirectory);
        ownsExecutionDirectory = true;
        for (const fileName of relativePaths.streamFileNames) {
          const filePath = path.join(executionDirectory, fileName);
          streams.push({
            channel: channelForFileName(fileName),
            fileName,
            filePath,
            file: await operations.openExclusive(filePath),
            fileClosed: false,
            hash: createHash('sha256'),
            expectedSequence: 0,
            observedBytes: 0,
            persistedBytes: 0,
            directInlineFallbackChunks: [],
            directInlineFallbackBytes: 0,
            directInlineFallbackOverflowed: false,
            directLiveTailInitialized: false,
            directLiveHashedBytes: 0,
            directLiveTargetBytes: 0,
            directLiveTailAbort: false,
          });
        }
      } catch (error) {
        await closeStreams(streams);
        // 相同 execution identity 的第二次 open 不能清理第一位 writer 正在使用的目录。
        if (ownsExecutionDirectory) {
          await operations.removeDirectory(executionDirectory).catch(() => undefined);
        }
        return {
          status: 'unavailable',
          failure: createFailure({
            error,
            stage: 'open',
            occurredAtMs: now(),
            lastPersistedOffset: 0,
          }),
        };
      }

      return {
        status: 'opened',
        writer: new FileCommandOutputArtifactWriter(
          request,
          streams,
          executionDirectory,
          relativePaths.manifestFileName,
          operations,
          now,
          writerLimits,
        ),
      };
    },
  };
}

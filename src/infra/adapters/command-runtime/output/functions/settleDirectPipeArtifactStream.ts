import { createHash, type Hash } from 'node:crypto';

import {
  CommandOutputArtifactFailureSchema,
  type CommandOutputArtifactDirectPipeStreamInput,
  type CommandOutputArtifactFailure,
  type CommandOutputSourceCompletion,
  type CommandOutputStreamSummary,
} from '../../../../../domains/commands/definitions/commandOutputArtifact';
import type {
  CommandOutputArtifactFileStat,
  CommandOutputArtifactReadableFile,
  CommandOutputArtifactWritableFile,
} from '../definitions/commandOutputArtifactFileOperations';
import { writeCommandOutputArtifactFileFully } from './writeCommandOutputArtifactFileFully';

const DIRECT_READ_CHUNK_BYTES = 64 * 1024;

export interface ResolvedDirectPipeFileOperations {
  lstatFile(filePath: string): Promise<CommandOutputArtifactFileStat>;
  openReadOnly(filePath: string): Promise<CommandOutputArtifactReadableFile>;
  openExistingForWrite(filePath: string): Promise<CommandOutputArtifactWritableFile>;
}

export interface DirectPipeArtifactStreamSettlement {
  readonly summary: CommandOutputStreamSummary;
  readonly textComplete: boolean;
}

function assertTimestamp(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error('now() must be a non-negative safe integer');
  }
  return value;
}

function createFailure(input: {
  readonly code: CommandOutputArtifactFailure['code'];
  readonly occurredAtMs: number;
  readonly lastPersistedOffset: number;
}): CommandOutputArtifactFailure {
  return CommandOutputArtifactFailureSchema.parse({
    code: input.code,
    stage: 'finalize',
    occurred_at_ms: assertTimestamp(input.occurredAtMs),
    last_persisted_offset: input.lastPersistedOffset,
  });
}

function buildVerifiedSummary(input: {
  readonly sourceCompletion: CommandOutputSourceCompletion;
  readonly bytes: number;
  readonly sha256: string;
}): CommandOutputStreamSummary {
  if (input.sourceCompletion === 'interrupted') {
    return {
      status: 'incomplete',
      source_completion: 'interrupted',
      observed_bytes: input.bytes,
      persisted_bytes: input.bytes,
      last_persisted_offset: input.bytes,
      sha256: input.sha256,
    };
  }
  return {
    status: 'complete',
    source_completion: 'complete',
    observed_bytes: input.bytes,
    persisted_bytes: input.bytes,
    last_persisted_offset: input.bytes,
    sha256: input.sha256,
  };
}

function copyOwnedSlice(buffer: Uint8Array, start: number, end: number): Uint8Array {
  const copy = new Uint8Array(end - start);
  copy.set(buffer.subarray(start, end));
  return copy;
}

function createSpilledTextForwarder(
  onSpilledChunk: ((bytes: Uint8Array) => Promise<void> | void) | undefined,
  maxRemainingTextBytes: number | undefined,
): {
  forward(slice: Uint8Array): Promise<void>;
  readonly deliveredBytes: number;
  readonly budgetExceeded: boolean;
} {
  let deliveredBytes = 0;
  let budgetExceeded = false;
  return {
    async forward(slice: Uint8Array): Promise<void> {
      if (slice.byteLength === 0) return;
      if (maxRemainingTextBytes !== undefined) {
        const remaining = maxRemainingTextBytes - deliveredBytes;
        if (remaining <= 0) {
          budgetExceeded = true;
          return;
        }
        if (slice.byteLength > remaining) {
          if (onSpilledChunk) {
            await onSpilledChunk(copyOwnedSlice(slice, 0, remaining));
          }
          deliveredBytes += remaining;
          budgetExceeded = true;
          return;
        }
      }
      if (onSpilledChunk) {
        await onSpilledChunk(copyOwnedSlice(slice, 0, slice.byteLength));
      }
      deliveredBytes += slice.byteLength;
    },
    get deliveredBytes() {
      return deliveredBytes;
    },
    get budgetExceeded() {
      return budgetExceeded;
    },
  };
}

async function streamFileRange(input: {
  readonly operations: ResolvedDirectPipeFileOperations;
  readonly filePath: string;
  readonly startOffset: number;
  readonly endOffset: number;
  readonly onChunk: (chunk: Uint8Array, chunkOffset: number) => Promise<void> | void;
}): Promise<void> {
  if (input.endOffset <= input.startOffset) return;
  const file = await input.operations.openReadOnly(input.filePath);
  const buffer = Buffer.allocUnsafe(
    Math.min(DIRECT_READ_CHUNK_BYTES, input.endOffset - input.startOffset),
  );
  let position = input.startOffset;
  try {
    while (position < input.endOffset) {
      const requested = Math.min(buffer.byteLength, input.endOffset - position);
      const result = await file.read(buffer, 0, requested, position);
      if (result.bytesRead <= 0) {
        throw Object.assign(
          new Error('unexpected EOF while reading direct command output artifact'),
          { code: 'EIO' },
        );
      }
      await input.onChunk(buffer.subarray(0, result.bytesRead), position);
      position += result.bytesRead;
    }
  } finally {
    await file.close();
  }
}

function hashFallbackPrefix(chunks: readonly Uint8Array[], length: number): string {
  const hash = createHash('sha256');
  let remaining = length;
  for (const chunk of chunks) {
    if (remaining <= 0) break;
    const take = Math.min(remaining, chunk.byteLength);
    hash.update(take === chunk.byteLength ? chunk : chunk.subarray(0, take));
    remaining -= take;
  }
  return hash.digest('hex');
}

async function writeInlineFallbackFromOffset(input: {
  readonly operations: ResolvedDirectPipeFileOperations;
  readonly filePath: string;
  readonly chunks: readonly Uint8Array[];
  readonly startOffset: number;
}): Promise<
  | { readonly status: 'succeeded' }
  | { readonly status: 'failed'; readonly error: unknown; readonly persistedBytes: number }
> {
  let file: CommandOutputArtifactWritableFile;
  try {
    file = await input.operations.openExistingForWrite(input.filePath);
  } catch (error: unknown) {
    return { status: 'failed', error, persistedBytes: input.startOffset };
  }
  let writtenOffset = input.startOffset;
  let logicalOffset = 0;
  try {
    for (const chunk of input.chunks) {
      const chunkEnd = logicalOffset + chunk.byteLength;
      if (chunkEnd <= input.startOffset) {
        logicalOffset = chunkEnd;
        continue;
      }
      const sliceStart = Math.max(0, input.startOffset - logicalOffset);
      const slice = sliceStart === 0 ? chunk : chunk.subarray(sliceStart);
      await writeCommandOutputArtifactFileFully(
        file,
        slice,
        writtenOffset,
        persisted => {
          writtenOffset += persisted.byteLength;
        },
      );
      logicalOffset = chunkEnd;
    }
    return { status: 'succeeded' };
  } catch (error: unknown) {
    return { status: 'failed', error, persistedBytes: writtenOffset };
  } finally {
    await file.close().catch(() => undefined);
  }
}

async function replayFallbackChunks(
  chunks: readonly Uint8Array[],
  onReplayChunk: ((bytes: Uint8Array, chunkOffset: number) => Promise<void> | void) | undefined,
): Promise<void> {
  if (!onReplayChunk) return;
  let offset = 0;
  for (const chunk of chunks) {
    await onReplayChunk(chunk, offset);
    offset += chunk.byteLength;
  }
}

async function verifyInlineDiskPrefix(input: {
  readonly operations: ResolvedDirectPipeFileOperations;
  readonly filePath: string;
  readonly inlineBytes: number;
  readonly expectedInlineDigest: string;
}): Promise<boolean> {
  if (input.inlineBytes === 0) return true;
  const prefixHash = createHash('sha256');
  await streamFileRange({
    operations: input.operations,
    filePath: input.filePath,
    startOffset: 0,
    endOffset: input.inlineBytes,
    onChunk(chunk) {
      prefixHash.update(chunk);
    },
  });
  return prefixHash.digest('hex') === input.expectedInlineDigest;
}

/**
 * 校验并采纳 runner 直写到宿主预创建路径的单条 pipe 原始输出流：
 * - 小输出或已由运行期尾随完整核验且摘要匹配时零二次读盘；
 * - 未核验尾部单趟 64 KiB 顺序读盘同时完成 SHA-256 核验与文本背压投影；
 * - 非自然结束（取消/超时/失联）可对剩余文本投影设上限，同时仍完成全量 raw SHA-256 核验；
 * - runner 存储失败或失联崩溃时诚实采纳已落盘前缀，不掩盖截断或校验不一致。
 */
export async function settleDirectPipeArtifactStream(input: {
  readonly filePath: string;
  readonly inlineBytes: number;
  /** 已经纳入 `inlineHash` 且已交付给文本投影的累计字节偏移（>= `inlineBytes`）。 */
  readonly alreadyProjectedBytes: number;
  /** 仅当运行期尾随已推进超出 `inlineBytes` 时提供 `[0 .. inlineBytes)` 的快照摘要。 */
  readonly inlineDigest?: string;
  readonly inlineHash: Hash;
  readonly fallbackChunks: readonly Uint8Array[];
  readonly hasFullInlineFallback: boolean;
  readonly streamInput: CommandOutputArtifactDirectPipeStreamInput;
  readonly operations: ResolvedDirectPipeFileOperations;
  readonly now: () => number;
  readonly classifyError: (error: unknown) => CommandOutputArtifactFailure['code'];
}): Promise<DirectPipeArtifactStreamSettlement> {
  const { streamInput, inlineBytes, alreadyProjectedBytes, inlineHash } = input;
  const { runnerReport, sourceCompletion, maxRemainingTextBytes } = streamInput;

  let actualDiskSize: number;
  try {
    const stat = await input.operations.lstatFile(input.filePath);
    if (!stat.isFile || stat.isSymbolicLink) {
      throw Object.assign(
        new Error('direct command output artifact path is not a regular file'),
        { code: 'ELOOP' },
      );
    }
    actualDiskSize = stat.size;
  } catch (error: unknown) {
    const observedBytes = runnerReport ? runnerReport.observedBytes : alreadyProjectedBytes;
    return {
      summary: {
        status: 'incomplete',
        source_completion: sourceCompletion,
        observed_bytes: observedBytes,
        persisted_bytes: 0,
        last_persisted_offset: 0,
        first_error: createFailure({
          code: input.classifyError(error),
          occurredAtMs: input.now(),
          lastPersistedOffset: 0,
        }),
      },
      textComplete: !streamInput.replayFromOffsetZero && alreadyProjectedBytes === observedBytes,
    };
  }

  // 分支 1：runner 报告整条流已完整直写落盘。
  if (runnerReport?.status === 'persisted') {
    const expectedBytes = runnerReport.persistedBytes;
    if (
      runnerReport.observedBytes !== expectedBytes
      || alreadyProjectedBytes > expectedBytes
      || actualDiskSize !== expectedBytes
    ) {
      return {
        summary: {
          status: 'incomplete',
          source_completion: sourceCompletion,
          observed_bytes: Math.max(runnerReport.observedBytes, alreadyProjectedBytes),
          persisted_bytes: 0,
          last_persisted_offset: 0,
          first_error: createFailure({
            code: 'io_failure',
            occurredAtMs: input.now(),
            lastPersistedOffset: 0,
          }),
        },
        textComplete: false,
      };
    }

    if (streamInput.replayFromOffsetZero && expectedBytes > 0) {
      const replayHash = createHash('sha256');
      try {
        await streamFileRange({
          operations: input.operations,
          filePath: input.filePath,
          startOffset: 0,
          endOffset: expectedBytes,
          async onChunk(chunk, chunkOffset) {
            replayHash.update(chunk);
            if (streamInput.onReplayChunk) {
              await streamInput.onReplayChunk(
                copyOwnedSlice(chunk, 0, chunk.byteLength),
                chunkOffset,
              );
            }
          },
        });
      } catch (error: unknown) {
        return {
          summary: {
            status: 'incomplete',
            source_completion: sourceCompletion,
            observed_bytes: expectedBytes,
            persisted_bytes: 0,
            last_persisted_offset: 0,
            first_error: createFailure({
              code: input.classifyError(error),
              occurredAtMs: input.now(),
              lastPersistedOffset: 0,
            }),
          },
          textComplete: false,
        };
      }
      const verifiedDigest = replayHash.digest('hex');
      if (verifiedDigest !== runnerReport.sha256) {
        return {
          summary: {
            status: 'incomplete',
            source_completion: sourceCompletion,
            observed_bytes: expectedBytes,
            persisted_bytes: 0,
            last_persisted_offset: 0,
            first_error: createFailure({
              code: 'io_failure',
              occurredAtMs: input.now(),
              lastPersistedOffset: 0,
            }),
          },
          textComplete: false,
        };
      }
      return {
        summary: buildVerifiedSummary({
          sourceCompletion,
          bytes: expectedBytes,
          sha256: verifiedDigest,
        }),
        textComplete: true,
      };
    }

    // 零额外读盘快路径：全部字节都已 inline 或运行期尾随核验，且盘面大小匹配，直接比对 SHA-256。
    if (alreadyProjectedBytes === expectedBytes) {
      const hostDigest = inlineHash.digest('hex');
      if (hostDigest !== runnerReport.sha256) {
        return {
          summary: {
            status: 'incomplete',
            source_completion: sourceCompletion,
            observed_bytes: expectedBytes,
            persisted_bytes: 0,
            last_persisted_offset: 0,
            first_error: createFailure({
              code: 'io_failure',
              occurredAtMs: input.now(),
              lastPersistedOffset: 0,
            }),
          },
          textComplete: false,
        };
      }
      return {
        summary: buildVerifiedSummary({
          sourceCompletion,
          bytes: expectedBytes,
          sha256: hostDigest,
        }),
        textComplete: true,
      };
    }

    // 溢写剩余尾部单趟核验：从 alreadyProjectedBytes 顺读到 EOF，延续 SHA-256 并按预算向文本层背压投递。
    const forwarder = createSpilledTextForwarder(
      streamInput.onSpilledChunk,
      maxRemainingTextBytes,
    );
    try {
      await streamFileRange({
        operations: input.operations,
        filePath: input.filePath,
        startOffset: alreadyProjectedBytes,
        endOffset: expectedBytes,
        async onChunk(chunk) {
          inlineHash.update(chunk);
          await forwarder.forward(chunk);
        },
      });
    } catch (error: unknown) {
      return {
        summary: {
          status: 'incomplete',
          source_completion: sourceCompletion,
          observed_bytes: expectedBytes,
          persisted_bytes: 0,
          last_persisted_offset: 0,
          first_error: createFailure({
            code: input.classifyError(error),
            occurredAtMs: input.now(),
            lastPersistedOffset: 0,
          }),
        },
        textComplete: false,
      };
    }
    const hostDigest = inlineHash.digest('hex');
    if (hostDigest !== runnerReport.sha256) {
      return {
        summary: {
          status: 'incomplete',
          source_completion: sourceCompletion,
          observed_bytes: expectedBytes,
          persisted_bytes: 0,
          last_persisted_offset: 0,
          first_error: createFailure({
            code: 'io_failure',
            occurredAtMs: input.now(),
            lastPersistedOffset: 0,
          }),
        },
        textComplete: false,
      };
    }
    return {
      summary: buildVerifiedSummary({
        sourceCompletion,
        bytes: expectedBytes,
        sha256: hostDigest,
      }),
      textComplete: !forwarder.budgetExceeded,
    };
  }

  // 分支 2：runner 直写遇到存储失败（ENOSPC/EACCES/EIO 等），按盘面已落盘前缀诚实采纳。
  if (runnerReport?.status === 'failed') {
    const observedBytes = Math.max(runnerReport.observedBytes, alreadyProjectedBytes);
    const adoptedPersisted = Math.min(actualDiskSize, runnerReport.persistedBytes, observedBytes);
    const forwarder = createSpilledTextForwarder(
      streamInput.onSpilledChunk,
      maxRemainingTextBytes,
    );
    let textReadFailed = false;
    try {
      if (streamInput.replayFromOffsetZero && adoptedPersisted > 0) {
        await streamFileRange({
          operations: input.operations,
          filePath: input.filePath,
          startOffset: 0,
          endOffset: adoptedPersisted,
          async onChunk(chunk, chunkOffset) {
            if (streamInput.onReplayChunk) {
              await streamInput.onReplayChunk(
                copyOwnedSlice(chunk, 0, chunk.byteLength),
                chunkOffset,
              );
            }
          },
        });
      } else if (!streamInput.replayFromOffsetZero && adoptedPersisted > alreadyProjectedBytes) {
        await streamFileRange({
          operations: input.operations,
          filePath: input.filePath,
          startOffset: alreadyProjectedBytes,
          endOffset: adoptedPersisted,
          async onChunk(chunk) {
            await forwarder.forward(chunk);
          },
        });
      }
    } catch {
      textReadFailed = true;
    }

    const textDelivered = streamInput.replayFromOffsetZero
      ? (textReadFailed ? 0 : adoptedPersisted)
      : (textReadFailed ? alreadyProjectedBytes : alreadyProjectedBytes + forwarder.deliveredBytes);
    return {
      summary: {
        status: 'incomplete',
        source_completion: sourceCompletion,
        observed_bytes: observedBytes,
        persisted_bytes: adoptedPersisted,
        last_persisted_offset: adoptedPersisted,
        first_error: CommandOutputArtifactFailureSchema.parse({
          ...runnerReport.failure,
          last_persisted_offset: adoptedPersisted,
        }),
      },
      textComplete: !textReadFailed && !forwarder.budgetExceeded && textDelivered === observedBytes,
    };
  }

  // 分支 3A：兼容未报告 direct_raw_write 的旧/桩 runner 正常结束。
  if (sourceCompletion === 'complete') {
    if (actualDiskSize > 0) {
      return {
        summary: {
          status: 'incomplete',
          source_completion: 'complete',
          observed_bytes: Math.max(inlineBytes, actualDiskSize),
          persisted_bytes: 0,
          last_persisted_offset: 0,
          first_error: createFailure({
            code: 'io_failure',
            occurredAtMs: input.now(),
            lastPersistedOffset: 0,
          }),
        },
        textComplete: false,
      };
    }
    if (inlineBytes === 0) {
      return {
        summary: buildVerifiedSummary({
          sourceCompletion: 'complete',
          bytes: 0,
          sha256: inlineHash.digest('hex'),
        }),
        textComplete: !streamInput.replayFromOffsetZero,
      };
    }
    if (!input.hasFullInlineFallback) {
      return {
        summary: {
          status: 'incomplete',
          source_completion: 'complete',
          observed_bytes: inlineBytes,
          persisted_bytes: 0,
          last_persisted_offset: 0,
          first_error: createFailure({
            code: 'sink_overloaded',
            occurredAtMs: input.now(),
            lastPersistedOffset: 0,
          }),
        },
        textComplete: !streamInput.replayFromOffsetZero,
      };
    }
    const writeResult = await writeInlineFallbackFromOffset({
      operations: input.operations,
      filePath: input.filePath,
      chunks: input.fallbackChunks,
      startOffset: 0,
    });
    if (writeResult.status === 'failed') {
      return {
        summary: {
          status: 'incomplete',
          source_completion: 'complete',
          observed_bytes: inlineBytes,
          persisted_bytes: writeResult.persistedBytes,
          last_persisted_offset: writeResult.persistedBytes,
          first_error: createFailure({
            code: input.classifyError(writeResult.error),
            occurredAtMs: input.now(),
            lastPersistedOffset: writeResult.persistedBytes,
          }),
        },
        textComplete: !streamInput.replayFromOffsetZero,
      };
    }
    if (streamInput.replayFromOffsetZero) {
      await replayFallbackChunks(input.fallbackChunks, streamInput.onReplayChunk);
    }
    return {
      summary: buildVerifiedSummary({
        sourceCompletion: 'complete',
        bytes: inlineBytes,
        sha256: inlineHash.digest('hex'),
      }),
      textComplete: true,
    };
  }

  // 分支 3B：runtime_lost / 协议失败崩溃恢复，从磁盘采纳真实已刷盘前缀并按预算同步文本尾部。
  if (actualDiskSize === 0 && inlineBytes === 0) {
    return {
      summary: buildVerifiedSummary({
        sourceCompletion: 'interrupted',
        bytes: 0,
        sha256: inlineHash.digest('hex'),
      }),
      textComplete: false,
    };
  }

  if (actualDiskSize < inlineBytes) {
    if (!input.hasFullInlineFallback) {
      return {
        summary: {
          status: 'incomplete',
          source_completion: 'interrupted',
          observed_bytes: inlineBytes,
          persisted_bytes: actualDiskSize,
          last_persisted_offset: actualDiskSize,
          first_error: createFailure({
            code: 'sink_overloaded',
            occurredAtMs: input.now(),
            lastPersistedOffset: actualDiskSize,
          }),
        },
        textComplete: false,
      };
    }
    if (actualDiskSize > 0) {
      const diskPrefixHash = createHash('sha256');
      try {
        await streamFileRange({
          operations: input.operations,
          filePath: input.filePath,
          startOffset: 0,
          endOffset: actualDiskSize,
          onChunk(chunk) {
            diskPrefixHash.update(chunk);
          },
        });
      } catch (error: unknown) {
        return {
          summary: {
            status: 'incomplete',
            source_completion: 'interrupted',
            observed_bytes: inlineBytes,
            persisted_bytes: 0,
            last_persisted_offset: 0,
            first_error: createFailure({
              code: input.classifyError(error),
              occurredAtMs: input.now(),
              lastPersistedOffset: 0,
            }),
          },
          textComplete: false,
        };
      }
      if (diskPrefixHash.digest('hex') !== hashFallbackPrefix(input.fallbackChunks, actualDiskSize)) {
        return {
          summary: {
            status: 'incomplete',
            source_completion: 'interrupted',
            observed_bytes: inlineBytes,
            persisted_bytes: 0,
            last_persisted_offset: 0,
            first_error: createFailure({
              code: 'io_failure',
              occurredAtMs: input.now(),
              lastPersistedOffset: 0,
            }),
          },
          textComplete: false,
        };
      }
    }
    const writeResult = await writeInlineFallbackFromOffset({
      operations: input.operations,
      filePath: input.filePath,
      chunks: input.fallbackChunks,
      startOffset: actualDiskSize,
    });
    if (writeResult.status === 'failed') {
      return {
        summary: {
          status: 'incomplete',
          source_completion: 'interrupted',
          observed_bytes: inlineBytes,
          persisted_bytes: writeResult.persistedBytes,
          last_persisted_offset: writeResult.persistedBytes,
          first_error: createFailure({
            code: input.classifyError(writeResult.error),
            occurredAtMs: input.now(),
            lastPersistedOffset: writeResult.persistedBytes,
          }),
        },
        textComplete: false,
      };
    }
    if (streamInput.replayFromOffsetZero) {
      await replayFallbackChunks(input.fallbackChunks, streamInput.onReplayChunk);
    }
    return {
      summary: buildVerifiedSummary({
        sourceCompletion: 'interrupted',
        bytes: inlineBytes,
        sha256: inlineHash.digest('hex'),
      }),
      textComplete: false,
    };
  }

  // 运行期尾随已经把 `[inlineBytes .. alreadyProjectedBytes)` 顺读入 `inlineHash`：
  // 只需快速核验 `[0 .. inlineBytes)` 盘面前缀一致，即可免重复读已尾随区间，直接续算剩余尾部。
  if (
    !streamInput.replayFromOffsetZero
    && alreadyProjectedBytes > inlineBytes
    && actualDiskSize >= alreadyProjectedBytes
    && input.inlineDigest !== undefined
  ) {
    try {
      const inlineMatchesDisk = await verifyInlineDiskPrefix({
        operations: input.operations,
        filePath: input.filePath,
        inlineBytes,
        expectedInlineDigest: input.inlineDigest,
      });
      if (inlineMatchesDisk) {
        const forwarder = createSpilledTextForwarder(
          streamInput.onSpilledChunk,
          maxRemainingTextBytes,
        );
        await streamFileRange({
          operations: input.operations,
          filePath: input.filePath,
          startOffset: alreadyProjectedBytes,
          endOffset: actualDiskSize,
          async onChunk(chunk) {
            inlineHash.update(chunk);
            await forwarder.forward(chunk);
          },
        });
        return {
          summary: buildVerifiedSummary({
            sourceCompletion: 'interrupted',
            bytes: actualDiskSize,
            sha256: inlineHash.digest('hex'),
          }),
          textComplete: false,
        };
      }
    } catch (error: unknown) {
      return {
        summary: {
          status: 'incomplete',
          source_completion: 'interrupted',
          observed_bytes: actualDiskSize,
          persisted_bytes: 0,
          last_persisted_offset: 0,
          first_error: createFailure({
            code: input.classifyError(error),
            occurredAtMs: input.now(),
            lastPersistedOffset: 0,
          }),
        },
        textComplete: false,
      };
    }
  }

  // 磁盘已落盘 actualDiskSize >= inlineBytes（含 runner 突发途中被 SIGKILL 后遗留的溢写前缀）。
  const diskHash = createHash('sha256');
  const expectedInlineDigest = !streamInput.replayFromOffsetZero && inlineBytes > 0
    ? (input.inlineDigest ?? inlineHash.digest('hex'))
    : undefined;
  const prefixHash = expectedInlineDigest ? createHash('sha256') : undefined;
  let prefixMatchesInline = expectedInlineDigest === undefined;
  const forwarder = createSpilledTextForwarder(
    streamInput.onSpilledChunk,
    maxRemainingTextBytes,
  );

  try {
    await streamFileRange({
      operations: input.operations,
      filePath: input.filePath,
      startOffset: 0,
      endOffset: actualDiskSize,
      async onChunk(chunk, chunkOffset) {
        diskHash.update(chunk);
        if (streamInput.replayFromOffsetZero) {
          if (streamInput.onReplayChunk) {
            await streamInput.onReplayChunk(
              copyOwnedSlice(chunk, 0, chunk.byteLength),
              chunkOffset,
            );
          }
          return;
        }
        if (prefixHash && chunkOffset < inlineBytes) {
          const prefixEndInChunk = Math.min(chunk.byteLength, inlineBytes - chunkOffset);
          prefixHash.update(chunk.subarray(0, prefixEndInChunk));
          if (chunkOffset + prefixEndInChunk === inlineBytes) {
            prefixMatchesInline = prefixHash.digest('hex') === expectedInlineDigest;
          }
          if (prefixEndInChunk < chunk.byteLength && prefixMatchesInline) {
            await forwarder.forward(chunk.subarray(prefixEndInChunk, chunk.byteLength));
          }
          return;
        }
        if (prefixMatchesInline) {
          await forwarder.forward(chunk);
        }
      },
    });
  } catch (error: unknown) {
    return {
      summary: {
        status: 'incomplete',
        source_completion: 'interrupted',
        observed_bytes: actualDiskSize,
        persisted_bytes: 0,
        last_persisted_offset: 0,
        first_error: createFailure({
          code: input.classifyError(error),
          occurredAtMs: input.now(),
          lastPersistedOffset: 0,
        }),
      },
      textComplete: false,
    };
  }

  return {
    summary: buildVerifiedSummary({
      sourceCompletion: 'interrupted',
      bytes: actualDiskSize,
      sha256: diskHash.digest('hex'),
    }),
    textComplete: false,
  };
}

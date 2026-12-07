import { createHash, type Hash } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import fsp from 'node:fs/promises';

import { isObjectLike } from '@linnya/foundation';
import type {
  CommandRunnerDirectRawWriteFailureCode,
  CommandRunnerDirectRawWriteFailureV1,
  CommandRunnerDirectRawWriteV1,
} from '@app/schemas/commands';

export const EMPTY_DIRECT_RAW_SHA256_HEX =
  'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

const MAX_COALESCED_WRITE_BYTES = 64 * 1024;

export interface DirectRawWritableFile {
  write(
    bytes: Uint8Array,
    offset: number,
    length: number,
    position: number,
  ): Promise<{ readonly bytesWritten: number }>;
  close(): Promise<void>;
}

export type OpenDirectRawFile = (
  filePath: string,
) => Promise<DirectRawWritableFile>;

export interface DirectRawFileStreamWriterLimits {
  readonly highWaterBytes: number;
  readonly lowWaterBytes: number;
}

export const DEFAULT_DIRECT_RAW_FILE_STREAM_WRITER_LIMITS: DirectRawFileStreamWriterLimits =
  Object.freeze({
    highWaterBytes: 512 * 1024,
    lowWaterBytes: 256 * 1024,
  });

export interface DirectRawFileStreamWriter {
  /**
   * 同步接纳已经独占所有权的不可变字节块并排队顺序落盘。
   * 返回 `true` 表示待写队列达到高水位，调用方应暂停子进程 pipe；磁盘失败后不再施加背压。
   */
  enqueue(bytes: Uint8Array): boolean;
  /**
   * 等待全部已入队字节落盘并关闭文件句柄，返回终态直写元数据。
   * 不会向外抛异常；存储失败统一收口为 `status: 'failed'`。
   */
  finalize(inlineDeliveredBytes: number): Promise<CommandRunnerDirectRawWriteV1>;
  /**
   * 丢弃尚未开始写入的排队字节，等待当前在途写完成并安全关闭句柄，避免异常终止时泄漏 fd。
   */
  closeOnAbort(): Promise<void>;
}

function validateLimits(
  limits: DirectRawFileStreamWriterLimits,
): DirectRawFileStreamWriterLimits {
  if (!Number.isSafeInteger(limits.highWaterBytes) || limits.highWaterBytes <= 0) {
    throw new Error('direct raw writer highWaterBytes must be a positive safe integer');
  }
  if (
    !Number.isSafeInteger(limits.lowWaterBytes)
    || limits.lowWaterBytes < 0
    || limits.lowWaterBytes > limits.highWaterBytes
  ) {
    throw new Error(
      'direct raw writer lowWaterBytes must be a non-negative safe integer <= highWaterBytes',
    );
  }
  return Object.freeze({
    highWaterBytes: limits.highWaterBytes,
    lowWaterBytes: limits.lowWaterBytes,
  });
}

export function classifyDirectRawStorageError(
  error: unknown,
): CommandRunnerDirectRawWriteFailureCode {
  const code = isObjectLike(error) && typeof error.code === 'string'
    ? error.code
    : undefined;
  switch (code) {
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

/**
 * 仅打开宿主预先以独占模式创建的空常规文件：拒绝符号链接、目录/FIFO 及非空目标，
 * 且绝不传入 `O_CREAT`。POSIX 下叠加 `O_NOFOLLOW` 在内核层关闭 TOCTOU 竞态。
 */
export async function openDirectRawFileSafe(
  filePath: string,
): Promise<DirectRawWritableFile> {
  const linkStat = await fsp.lstat(filePath);
  if (linkStat.isSymbolicLink()) {
    throw Object.assign(
      new Error('direct raw output target must not be a symbolic link'),
      { code: 'ELOOP' },
    );
  }
  if (!linkStat.isFile()) {
    throw Object.assign(
      new Error('direct raw output target must be a regular file'),
      { code: linkStat.isDirectory() ? 'EISDIR' : 'ENOTDIR' },
    );
  }
  const openFlags = fsConstants.O_WRONLY | (fsConstants.O_NOFOLLOW ?? 0);
  const handle = await fsp.open(filePath, openFlags);
  try {
    const fdStat = await handle.stat();
    if (!fdStat.isFile() || fdStat.size !== 0) {
      throw Object.assign(
        new Error('direct raw output target must be an empty regular file'),
        { code: fdStat.isDirectory() ? 'EISDIR' : 'EEXIST' },
      );
    }
    if (
      linkStat.ino !== 0
      && fdStat.ino !== 0
      && (fdStat.ino !== linkStat.ino || fdStat.dev !== linkStat.dev)
    ) {
      throw Object.assign(
        new Error('direct raw output target changed during open'),
        { code: 'ELOOP' },
      );
    }
  } catch (error) {
    try {
      await handle.close();
    } catch {
      // Closing a rejected file handle is best-effort; preserve the admission failure.
    }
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
}

/**
 * 单流原始输出直写器：
 * - 延迟打开：0 字节流零文件系统 syscall；
 * - 增量 SHA-256 与顺序精确偏移写入；
 * - 有界待写队列驱动子进程 pipe 背压（highWater 暂停，lowWater 恢复）；
 * - 首次磁盘失败后立即记录精确 offset、释放队列、关闭句柄并恢复 pipe 排空，防止子进程死锁。
 */
export function createDirectRawFileStreamWriter(input: {
  readonly filePath: string;
  readonly now: () => number;
  readonly onResume?: () => void;
  readonly onPersisted?: (persistedBytes: number) => void;
  readonly limits?: DirectRawFileStreamWriterLimits;
  readonly openFile?: OpenDirectRawFile;
}): DirectRawFileStreamWriter {
  const limits = validateLimits(input.limits ?? DEFAULT_DIRECT_RAW_FILE_STREAM_WRITER_LIMITS);
  const openFile = input.openFile ?? openDirectRawFileSafe;
  const queue: Array<Uint8Array | undefined> = [];
  let queueHead = 0;
  let queuedBytes = 0;
  let paused = false;
  let opened = false;
  let handle: DirectRawWritableFile | undefined;
  let handleClosed = false;
  let hash: Hash | undefined;
  let persistedBytes = 0;
  let failure: CommandRunnerDirectRawWriteFailureV1 | undefined;
  let pumpPromise: Promise<void> | undefined;
  let aborted = false;
  let finalized = false;
  let cachedFinalResult: Promise<CommandRunnerDirectRawWriteV1> | undefined;

  function compactQueueIfNeeded(): void {
    if (queueHead === queue.length) {
      queue.length = 0;
      queueHead = 0;
    } else if (queueHead >= 64 && queueHead * 2 >= queue.length) {
      queue.copyWithin(0, queueHead);
      queue.length -= queueHead;
      queueHead = 0;
    }
  }

  function clearPendingQueue(): void {
    queue.length = 0;
    queueHead = 0;
    queuedBytes = 0;
    if (paused) {
      paused = false;
      input.onResume?.();
    }
  }

  function maybeResume(): void {
    if (paused && queuedBytes <= limits.lowWaterBytes) {
      paused = false;
      input.onResume?.();
    }
  }

  function recordFailure(
    stage: CommandRunnerDirectRawWriteFailureV1['stage'],
    error: unknown,
  ): void {
    if (failure !== undefined) return;
    const occurredAtMs = input.now();
    failure = {
      code: classifyDirectRawStorageError(error),
      stage,
      occurred_at_ms: Number.isSafeInteger(occurredAtMs) && occurredAtMs >= 0 ? occurredAtMs : 0,
      last_persisted_offset: persistedBytes,
    };
    clearPendingQueue();
  }

  async function closeHandleIfOpen(
    stageOnError: CommandRunnerDirectRawWriteFailureV1['stage'],
  ): Promise<void> {
    if (!handle || handleClosed) return;
    const current = handle;
    handle = undefined;
    handleClosed = true;
    try {
      await current.close();
    } catch (error) {
      recordFailure(stageOnError, error);
    }
  }

  function dequeueBatch(): Uint8Array | undefined {
    if (queueHead >= queue.length) return undefined;
    const first = queue[queueHead];
    queue[queueHead] = undefined;
    queueHead += 1;
    compactQueueIfNeeded();
    if (!first) return undefined;
    if (first.byteLength >= MAX_COALESCED_WRITE_BYTES || queueHead >= queue.length) {
      return first;
    }
    const next = queue[queueHead];
    if (!next || first.byteLength + next.byteLength > MAX_COALESCED_WRITE_BYTES) {
      return first;
    }
    const parts: Uint8Array[] = [first];
    let totalBytes = first.byteLength;
    while (queueHead < queue.length) {
      const candidate = queue[queueHead];
      if (!candidate) {
        queueHead += 1;
        continue;
      }
      if (totalBytes + candidate.byteLength > MAX_COALESCED_WRITE_BYTES) break;
      queue[queueHead] = undefined;
      queueHead += 1;
      parts.push(candidate);
      totalBytes += candidate.byteLength;
    }
    compactQueueIfNeeded();
    const merged = new Uint8Array(totalBytes);
    let offset = 0;
    for (const part of parts) {
      merged.set(part, offset);
      offset += part.byteLength;
    }
    return merged;
  }

  async function ensureOpened(): Promise<DirectRawWritableFile | undefined> {
    if (handle) return handle;
    if (opened || failure !== undefined || aborted) return undefined;
    opened = true;
    try {
      const openedFile = await openFile(input.filePath);
      if (aborted) {
        try {
          await openedFile.close();
        } catch {
          // Best-effort close when aborted while opening.
        }
        return undefined;
      }
      handle = openedFile;
      hash = createHash('sha256');
      return handle;
    } catch (error) {
      recordFailure('open', error);
      return undefined;
    }
  }

  async function writeBatchFully(
    file: DirectRawWritableFile,
    batch: Uint8Array,
  ): Promise<void> {
    const digest = hash;
    if (!digest) {
      throw Object.assign(new Error('direct raw writer hash state is unavailable'), { code: 'EIO' });
    }
    let written = 0;
    while (written < batch.byteLength) {
      const result = await file.write(
        batch,
        written,
        batch.byteLength - written,
        persistedBytes,
      );
      if (!Number.isSafeInteger(result.bytesWritten) || result.bytesWritten <= 0) {
        throw Object.assign(new Error('direct raw output write made no progress'), { code: 'EIO' });
      }
      const persistedSlice = written === 0 && result.bytesWritten === batch.byteLength
        ? batch
        : batch.subarray(written, written + result.bytesWritten);
      digest.update(persistedSlice);
      persistedBytes += result.bytesWritten;
      written += result.bytesWritten;
    }
  }

  async function pump(): Promise<void> {
    while (queueHead < queue.length && failure === undefined && !aborted) {
      const batch = dequeueBatch();
      if (!batch) break;
      const batchBytes = batch.byteLength;
      try {
        const file = await ensureOpened();
        if (!file) break;
        const beforePersisted = persistedBytes;
        await writeBatchFully(file, batch);
        if (persistedBytes > beforePersisted) {
          input.onPersisted?.(persistedBytes);
        }
      } catch (error) {
        recordFailure('append', error);
        await closeHandleIfOpen('append');
        break;
      } finally {
        if (failure === undefined && !aborted) {
          queuedBytes = Math.max(0, queuedBytes - batchBytes);
          maybeResume();
        }
      }
    }
  }

  function schedulePump(): void {
    if (pumpPromise || failure !== undefined || aborted || queueHead >= queue.length) return;
    pumpPromise = pump().finally(() => {
      pumpPromise = undefined;
      if (failure === undefined && !aborted && queueHead < queue.length) {
        schedulePump();
      }
    });
  }

  return Object.freeze({
    enqueue(bytes: Uint8Array): boolean {
      if (bytes.byteLength === 0 || failure !== undefined || aborted || finalized) {
        return false;
      }
      queue.push(bytes);
      queuedBytes += bytes.byteLength;
      schedulePump();
      if (failure === undefined && !paused && queuedBytes >= limits.highWaterBytes) {
        paused = true;
      }
      return paused;
    },

    finalize(inlineDeliveredBytes: number): Promise<CommandRunnerDirectRawWriteV1> {
      if (cachedFinalResult) return cachedFinalResult;
      finalized = true;
      cachedFinalResult = (async (): Promise<CommandRunnerDirectRawWriteV1> => {
        while (pumpPromise || (failure === undefined && !aborted && queueHead < queue.length)) {
          if (!pumpPromise) schedulePump();
          await pumpPromise;
        }
        await closeHandleIfOpen('finalize');
        if (failure !== undefined) {
          return {
            status: 'failed',
            inline_delivered_bytes: inlineDeliveredBytes,
            persisted_bytes: persistedBytes,
            failure,
          };
        }
        return {
          status: 'persisted',
          inline_delivered_bytes: inlineDeliveredBytes,
          persisted_bytes: persistedBytes,
          sha256: hash ? hash.digest('hex') : EMPTY_DIRECT_RAW_SHA256_HEX,
        };
      })();
      return cachedFinalResult;
    },

    async closeOnAbort(): Promise<void> {
      aborted = true;
      clearPendingQueue();
      while (pumpPromise) {
        await pumpPromise;
      }
      await closeHandleIfOpen('finalize');
    },
  });
}

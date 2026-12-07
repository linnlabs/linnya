import { createHash } from 'node:crypto';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PassThrough, Readable } from 'node:stream';

import {
  PipeCommandLaunchSnapshotV1Schema,
  parseCommandRunnerRequest,
  type CommandRunnerEventV1,
  type CommandRunnerRequestV1,
} from '@app/schemas/commands';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { CommandRunnerEventTransport } from '../definitions/commandRunnerOutputTransport';
import { createBoundedCommandRunnerEventTransport } from '../functions/createBoundedCommandRunnerEventTransport';
import {
  classifyDirectRawStorageError,
  EMPTY_DIRECT_RAW_SHA256_HEX,
  openDirectRawFileSafe,
  type DirectRawWritableFile,
  type OpenDirectRawFile,
} from '../functions/createDirectRawFileStreamWriter';
import {
  createDisposablePipeCommandRun,
  DEFAULT_DIRECT_RAW_INLINE_IPC_MAX_BYTES,
  type DirectRawPipeOutputOptions,
} from '../orchestration/createDisposablePipeCommandRun';
import type {
  OwnedPipeProcess,
  OwnedProcessResourceReleaseResult,
  OwnedProcessRootExit,
  OwnedProcessTreeStopResult,
} from '../../../../../shared/process-runtime';

interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve(value: T): void;
  reject(error: unknown): void;
}

function deferred<T>(): Deferred<T> {
  let resolvePromise: (value: T) => void = () => {};
  let rejectPromise: (error: unknown) => void = () => {};
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = resolve;
    rejectPromise = reject;
  });
  return { promise, resolve: resolvePromise, reject: rejectPromise };
}

async function waitFor(predicate: () => boolean, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise<void>(resolve => setTimeout(resolve, 2));
  }
  throw new Error('condition was not observed before the test deadline');
}

function createFakeOwnedProcess() {
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const rootExit = deferred<OwnedProcessRootExit>();
  const rootClose = deferred<void>();
  const treeEmpty = deferred<OwnedProcessTreeStopResult>();
  const releaseResult = deferred<OwnedProcessResourceReleaseResult>();
  let stopCount = 0;
  let releaseCount = 0;

  const ownedProcess: OwnedPipeProcess = {
    stdout,
    stderr,
    rootExit: rootExit.promise,
    rootClose: rootClose.promise,
    treeEmpty: treeEmpty.promise,
    stopAndWaitForTreeEmpty() {
      stopCount += 1;
      return treeEmpty.promise;
    },
    release() {
      releaseCount += 1;
      return releaseResult.promise;
    },
  };

  return {
    stdout,
    stderr,
    rootExit,
    rootClose,
    treeEmpty,
    releaseResult,
    get stopCount() {
      return stopCount;
    },
    get releaseCount() {
      return releaseCount;
    },
    process: ownedProcess,
  };
}

function createDirectRawStartRequest(input: {
  readonly stdoutPath: string;
  readonly stderrPath: string;
  readonly hardTimeoutMs?: number;
}): Extract<CommandRunnerRequestV1, { readonly kind: 'command_runner_start' }> {
  const identity = {
    conversation_id: 'direct-raw-conversation',
    agent_run_id: 'direct-raw-agent-run',
    origin_tool_call_id: 'direct-raw-tool-call',
    command_execution_id: 'command_execution_00000000-0000-4000-8000-000000000301',
    owner_generation_id: 'command_owner_00000000-0000-4000-8000-000000000302',
    created_at_ms: 1_000,
  };
  const permission = {
    protocol_version: 1 as const,
    kind: 'command_permission_snapshot' as const,
    identity,
    base_level: 'standard' as const,
    effective_level: 'standard' as const,
    grant_source: 'global_setting' as const,
    internal_data_access: 'denied' as const,
  };
  const parsed = parseCommandRunnerRequest({
    protocol_version: 1,
    kind: 'command_runner_start',
    launch: PipeCommandLaunchSnapshotV1Schema.parse({
      protocol_version: 1,
      kind: 'pipe_command_launch_snapshot',
      conversation_root: process.cwd(),
      proposal: {
        protocol_version: 1,
        kind: 'shell_command_proposal',
        identity,
        command: 'printf direct-raw',
        cwd: process.cwd(),
        permission,
      },
      permission,
      mode: 'pipe',
      shell: {
        platform: 'macos',
        shell_semantics_id: 'zsh',
        shell_version: '5.9',
        snapshot_revision: 'direct-raw-test',
        output_text_encoding: 'utf-8',
        command_invocation_profile_id: 'plain-v1',
        executable_path: '/bin/zsh',
        argv_prefix: ['-f', '-c'],
      },
      environment: { revision: 'direct-raw-test', entries: {} },
      stdin: 'closed',
      lifecycle_policy: 'terminate_with_run',
      hard_timeout_ms: input.hardTimeoutMs ?? 60_000,
    }),
    direct_raw_output: {
      mode: 'pipe',
      stdout_path: input.stdoutPath,
      stderr_path: input.stderrPath,
    },
  });
  if (parsed.kind !== 'command_runner_start') {
    throw new Error('expected command_runner_start');
  }
  return parsed;
}

function readTerminalEvent(events: readonly CommandRunnerEventV1[]) {
  const terminal = events.find(event => event.kind === 'command_runner_terminal');
  if (!terminal || terminal.kind !== 'command_runner_terminal') {
    throw new Error('expected command_runner_terminal event');
  }
  return terminal;
}

const tempDirectories: string[] = [];

async function createTempArtifactDir(): Promise<{
  readonly dir: string;
  readonly stdoutPath: string;
  readonly stderrPath: string;
}> {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'linnya-direct-raw-'));
  tempDirectories.push(dir);
  const stdoutPath = path.join(dir, 'stdout.bin');
  const stderrPath = path.join(dir, 'stderr.bin');
  await (await fsp.open(stdoutPath, 'wx')).close();
  await (await fsp.open(stderrPath, 'wx')).close();
  return { dir, stdoutPath, stderrPath };
}

afterEach(async () => {
  for (const dir of tempDirectories.splice(0)) {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

describe('disposable pipe direct-raw output spill & backpressure', () => {
  it('16 MiB 快速突发完整直写落盘、精确校验 SHA-256，且仅内联 256 KiB 前缀', async () => {
    const { stdoutPath, stderrPath } = await createTempArtifactDir();
    const owner = createFakeOwnedProcess();
    const delivered: CommandRunnerEventV1[] = [];
    const transport = createBoundedCommandRunnerEventTransport({
      send: async (event) => {
        delivered.push(event);
      },
    });
    const run = createDisposablePipeCommandRun({
      request: createDirectRawStartRequest({ stdoutPath, stderrPath }),
      events: transport,
      launchOwnedProcess: async () => owner.process,
    });

    const running = run.start();
    await waitFor(() => delivered.some(event => event.kind === 'command_runner_started'));

    const totalChunks = 256;
    const chunkSize = 64 * 1024;
    const expectedHash = createHash('sha256');
    let pauseObserved = false;
    const originalPause = owner.stdout.pause.bind(owner.stdout);
    owner.stdout.pause = () => {
      pauseObserved = true;
      return originalPause();
    };

    for (let index = 0; index < totalChunks; index += 1) {
      const chunk = Buffer.alloc(chunkSize, (index * 31 + 7) & 0xff);
      expectedHash.update(chunk);
      owner.stdout.write(chunk);
    }
    owner.stdout.end();
    owner.stderr.end();
    owner.rootExit.resolve({ exitCode: 0, signal: null });
    owner.rootClose.resolve();
    owner.treeEmpty.resolve({ status: 'succeeded' });
    await waitFor(() => owner.releaseCount === 1);
    owner.releaseResult.resolve({ status: 'succeeded' });
    await running;

    const totalBytes = totalChunks * chunkSize;
    const expectedSha256 = expectedHash.digest('hex');
    const diskBytes = await fsp.readFile(stdoutPath);
    expect(diskBytes.byteLength).toBe(totalBytes);
    expect(createHash('sha256').update(diskBytes).digest('hex')).toBe(expectedSha256);
    expect(pauseObserved).toBe(true);

    const inlineStdoutEvents = delivered.filter(
      (event): event is Extract<CommandRunnerEventV1, { readonly kind: 'command_runner_output' }> => (
        event.kind === 'command_runner_output' && event.channel === 'stdout'
      ),
    );
    const inlineBytes = inlineStdoutEvents.reduce((sum, event) => sum + event.bytes.byteLength, 0);
    expect(inlineBytes).toBe(DEFAULT_DIRECT_RAW_INLINE_IPC_MAX_BYTES);
    expect(inlineStdoutEvents).toHaveLength(DEFAULT_DIRECT_RAW_INLINE_IPC_MAX_BYTES / chunkSize);

    const terminal = readTerminalEvent(delivered);
    expect(terminal.terminal.output_drain).toEqual({ status: 'complete' });
    expect(terminal.output_sources).toEqual({
      mode: 'pipe',
      stdout: {
        source_completion: 'complete',
        next_sequence: 4,
        observed_bytes: totalBytes,
        direct_raw_write: {
          status: 'persisted',
          inline_delivered_bytes: DEFAULT_DIRECT_RAW_INLINE_IPC_MAX_BYTES,
          persisted_bytes: totalBytes,
          sha256: expectedSha256,
        },
      },
      stderr: {
        source_completion: 'complete',
        next_sequence: 0,
        observed_bytes: 0,
        direct_raw_write: {
          status: 'persisted',
          inline_delivered_bytes: 0,
          persisted_bytes: 0,
          sha256: EMPTY_DIRECT_RAW_SHA256_HEX,
        },
      },
    });
  });

  it('0 字节通道延迟跳过所有文件 syscall，且内联小输出对调用方缓冲复用免疫', async () => {
    const { stdoutPath, stderrPath } = await createTempArtifactDir();
    const owner = createFakeOwnedProcess();
    const delivered: CommandRunnerEventV1[] = [];
    const openedPaths: string[] = [];
    const openFile: OpenDirectRawFile = async (filePath) => {
      openedPaths.push(filePath);
      return openDirectRawFileSafe(filePath);
    };
    const transport = createBoundedCommandRunnerEventTransport({
      send: async (event) => {
        delivered.push(event);
      },
    });
    const run = createDisposablePipeCommandRun({
      request: createDirectRawStartRequest({ stdoutPath, stderrPath }),
      events: transport,
      launchOwnedProcess: async () => owner.process,
      directRawOptions: { openFile },
    });

    const running = run.start();
    await waitFor(() => delivered.some(event => event.kind === 'command_runner_started'));

    const mutableBuffer = Buffer.from('hello\n', 'utf8');
    owner.stdout.write(mutableBuffer);
    // 立即覆盖原 Buffer，验证直写与内联 IPC 均持有独立快照。
    mutableBuffer.fill(0x58);
    owner.stdout.end();
    owner.stderr.end();
    owner.rootExit.resolve({ exitCode: 0, signal: null });
    owner.rootClose.resolve();
    owner.treeEmpty.resolve({ status: 'succeeded' });
    await waitFor(() => owner.releaseCount === 1);
    owner.releaseResult.resolve({ status: 'succeeded' });
    await running;

    expect(openedPaths).toEqual([stdoutPath]);
    expect(delivered.some(event => event.kind === 'command_runner_raw_progress')).toBe(false);
    expect(await fsp.readFile(stdoutPath, 'utf8')).toBe('hello\n');
    expect((await fsp.stat(stderrPath)).size).toBe(0);

    const expectedSha = createHash('sha256').update('hello\n').digest('hex');
    const inlineOutput = delivered.find(event => event.kind === 'command_runner_output');
    if (!inlineOutput || inlineOutput.kind !== 'command_runner_output') {
      throw new Error('expected inline stdout event');
    }
    expect(Buffer.from(inlineOutput.bytes).toString('utf8')).toBe('hello\n');
    expect(readTerminalEvent(delivered).output_sources).toEqual({
      mode: 'pipe',
      stdout: {
        source_completion: 'complete',
        next_sequence: 1,
        observed_bytes: 6,
        direct_raw_write: {
          status: 'persisted',
          inline_delivered_bytes: 6,
          persisted_bytes: 6,
          sha256: expectedSha,
        },
      },
      stderr: {
        source_completion: 'complete',
        next_sequence: 0,
        observed_bytes: 0,
        direct_raw_write: {
          status: 'persisted',
          inline_delivered_bytes: 0,
          persisted_bytes: 0,
          sha256: EMPTY_DIRECT_RAW_SHA256_HEX,
        },
      },
    });
  });

  it('拒绝符号链接、缺失文件与非空文件，同时继续排空子进程 pipe 防止死锁', async () => {
    const { dir, stdoutPath, stderrPath } = await createTempArtifactDir();
    const victimPath = path.join(dir, 'victim.bin');
    await fsp.writeFile(victimPath, 'keep-untouched');
    await fsp.unlink(stdoutPath);
    await fsp.symlink(victimPath, stdoutPath);

    // 缺失文件不会因 O_CREAT 被创建，非空常规文件也会被拒绝
    const missingPath = path.join(dir, 'missing.bin');
    await expect(openDirectRawFileSafe(missingPath)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(fsp.lstat(missingPath)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(openDirectRawFileSafe(victimPath)).rejects.toMatchObject({ code: 'EEXIST' });

    const owner = createFakeOwnedProcess();
    const delivered: CommandRunnerEventV1[] = [];
    let clock = 5_000;
    const run = createDisposablePipeCommandRun({
      request: createDirectRawStartRequest({ stdoutPath, stderrPath }),
      events: createBoundedCommandRunnerEventTransport({
        send: async (event) => {
          delivered.push(event);
        },
      }),
      launchOwnedProcess: async () => owner.process,
      now: () => {
        clock += 1;
        return clock;
      },
    });

    const running = run.start();
    await waitFor(() => delivered.some(event => event.kind === 'command_runner_started'));

    owner.stdout.write(Buffer.from('payload-must-not-touch-symlink'));
    owner.stdout.end();
    owner.stderr.end();
    owner.rootExit.resolve({ exitCode: 0, signal: null });
    owner.rootClose.resolve();
    owner.treeEmpty.resolve({ status: 'succeeded' });
    await waitFor(() => owner.releaseCount === 1);
    owner.releaseResult.resolve({ status: 'succeeded' });
    await running;

    expect(await fsp.readFile(victimPath, 'utf8')).toBe('keep-untouched');
    const terminal = readTerminalEvent(delivered);
    expect(terminal.terminal.output_drain).toEqual({ status: 'complete' });
    if (terminal.output_sources?.mode !== 'pipe') throw new Error('expected pipe settlement');
    expect(terminal.output_sources.stdout.source_completion).toBe('complete');
    expect(terminal.output_sources.stdout.observed_bytes).toBe(30);
    expect(terminal.output_sources.stdout.direct_raw_write).toMatchObject({
      status: 'failed',
      inline_delivered_bytes: 30,
      persisted_bytes: 0,
      failure: {
        code: 'path_unavailable',
        stage: 'open',
        last_persisted_offset: 0,
      },
    });
  });

  it('磁盘写入失败（ENOSPC）记录精确 offset、立即关闭句柄并恢复背压暂停的 pipe 继续排空', async () => {
    expect(classifyDirectRawStorageError({ code: 'ENOSPC' })).toBe('storage_full');
    expect(classifyDirectRawStorageError({ code: 'EDQUOT' })).toBe('quota_exceeded');
    expect(classifyDirectRawStorageError({ code: 'EACCES' })).toBe('permission_denied');
    expect(classifyDirectRawStorageError({ code: 'EROFS' })).toBe('permission_denied');
    expect(classifyDirectRawStorageError({ code: 'ELOOP' })).toBe('path_unavailable');
    expect(classifyDirectRawStorageError({ code: 'EIO' })).toBe('io_failure');
    expect(classifyDirectRawStorageError(new Error('unknown'))).toBe('io_failure');

    const { stdoutPath, stderrPath } = await createTempArtifactDir();
    const owner = createFakeOwnedProcess();
    const delivered: CommandRunnerEventV1[] = [];
    let writeCalls = 0;
    let closeCalls = 0;
    const firstWriteGate = deferred<void>();

    const openFile: OpenDirectRawFile = async (): Promise<DirectRawWritableFile> => ({
      async write(_bytes, _offset, length) {
        writeCalls += 1;
        if (writeCalls === 1) {
          await firstWriteGate.promise;
          // 模拟半块写入成功后第二次系统调用触发 ENOSPC
          return { bytesWritten: Math.min(length, 32 * 1024) };
        }
        throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' });
      },
      async close() {
        closeCalls += 1;
      },
    });

    const run = createDisposablePipeCommandRun({
      request: createDirectRawStartRequest({ stdoutPath, stderrPath }),
      events: createBoundedCommandRunnerEventTransport({
        send: async (event) => {
          delivered.push(event);
        },
      }),
      launchOwnedProcess: async () => owner.process,
      directRawOptions: {
        inlineMaxBytes: 64 * 1024,
        writerLimits: { highWaterBytes: 128 * 1024, lowWaterBytes: 64 * 1024 },
        openFile,
      },
    });

    const running = run.start();
    await waitFor(() => delivered.some(event => event.kind === 'command_runner_started'));

    // 写入 3 * 64 KiB，使队列超过 128 KiB 高水位并暂停 stdout
    const chunk = Buffer.alloc(64 * 1024, 0x61);
    owner.stdout.write(chunk);
    owner.stdout.write(chunk);
    owner.stdout.write(chunk);
    expect(owner.stdout.isPaused()).toBe(true);

    // 放行第一次写（写 32 KiB 后第二次触发 ENOSPC），应自动关闭句柄并恢复 stdout 排空
    firstWriteGate.resolve();
    await waitFor(() => closeCalls === 1 && !owner.stdout.isPaused());

    // 失败后继续写入 256 KiB，验证不触发额外磁盘写且子进程 pipe 完整排空
    for (let i = 0; i < 4; i += 1) owner.stdout.write(chunk);
    owner.stdout.end();
    owner.stderr.end();
    owner.rootExit.resolve({ exitCode: 0, signal: null });
    owner.rootClose.resolve();
    owner.treeEmpty.resolve({ status: 'succeeded' });
    await waitFor(() => owner.releaseCount === 1);
    owner.releaseResult.resolve({ status: 'succeeded' });
    await running;

    expect(closeCalls).toBe(1);
    expect(writeCalls).toBe(2);
    const terminal = readTerminalEvent(delivered);
    expect(terminal.terminal.output_drain).toEqual({ status: 'complete' });
    if (terminal.output_sources?.mode !== 'pipe') throw new Error('expected pipe settlement');
    expect(terminal.output_sources.stdout).toMatchObject({
      source_completion: 'complete',
      next_sequence: 1,
      observed_bytes: 7 * 64 * 1024,
      direct_raw_write: {
        status: 'failed',
        inline_delivered_bytes: 64 * 1024,
        persisted_bytes: 32 * 1024,
        failure: {
          code: 'storage_full',
          stage: 'append',
          last_persisted_offset: 32 * 1024,
        },
      },
    });
  });

  it('IPC overloaded 时仅切换通道为 raw_spill_only 而不标记流中断，unavailable 仍按 runtime_lost 收口并关句柄', async () => {
    const { stdoutPath, stderrPath } = await createTempArtifactDir();
    const owner = createFakeOwnedProcess();
    const delivered: CommandRunnerEventV1[] = [];
    const blockFirstSend = deferred<void>();
    let sendIndex = 0;

    const transport = createBoundedCommandRunnerEventTransport({
      limits: { maxPendingEvents: 1, maxPendingBytes: 1_024 },
      send: async (event) => {
        sendIndex += 1;
        delivered.push(event);
        if (event.kind === 'command_runner_output' && sendIndex === 2) {
          await blockFirstSend.promise;
        }
      },
    });
    const run = createDisposablePipeCommandRun({
      request: createDirectRawStartRequest({ stdoutPath, stderrPath }),
      events: transport,
      launchOwnedProcess: async () => owner.process,
    });

    const running = run.start();
    await waitFor(() => delivered.some(event => event.kind === 'command_runner_started'));

    // 第 1 块被 IPC 接纳并占满 1 帧预算，第 2/3 块在 IPC overloaded 时转入 raw_spill_only
    const payloadA = Buffer.from('first-inline-chunk\n');
    const payloadB = Buffer.from('second-spilled-chunk\n');
    const payloadC = Buffer.from('third-spilled-chunk\n');
    owner.stdout.write(payloadA);
    owner.stdout.write(payloadB);
    owner.stdout.write(payloadC);
    blockFirstSend.resolve();
    owner.stdout.end();
    owner.stderr.end();
    owner.rootExit.resolve({ exitCode: 0, signal: null });
    owner.rootClose.resolve();
    owner.treeEmpty.resolve({ status: 'succeeded' });
    await waitFor(() => owner.releaseCount === 1);
    owner.releaseResult.resolve({ status: 'succeeded' });
    await running;

    const fullPayload = Buffer.concat([payloadA, payloadB, payloadC]);
    expect(await fsp.readFile(stdoutPath)).toEqual(fullPayload);
    const terminal = readTerminalEvent(delivered);
    expect(terminal.terminal.output_drain).toEqual({ status: 'complete' });
    if (terminal.output_sources?.mode !== 'pipe') throw new Error('expected pipe settlement');
    expect(terminal.output_sources.stdout).toEqual({
      source_completion: 'complete',
      next_sequence: 1,
      observed_bytes: fullPayload.byteLength,
      direct_raw_write: {
        status: 'persisted',
        inline_delivered_bytes: payloadA.byteLength,
        persisted_bytes: fullPayload.byteLength,
        sha256: createHash('sha256').update(fullPayload).digest('hex'),
      },
    });

    // 验证 offerOutput 返回 unavailable 时触发 runtime_lost 且关闭直写句柄不泄漏
    const lost = await createTempArtifactDir();
    const lostOwner = createFakeOwnedProcess();
    let lostCloseCalls = 0;
    const lostTransport: CommandRunnerEventTransport = {
      offerOutput: () => ({ status: 'unavailable' }),
      sendControl: async (event) => {
        if (event.kind === 'command_runner_terminal') {
          throw new Error('ipc broken');
        }
      },
    };
    const lostRun = createDisposablePipeCommandRun({
      request: createDirectRawStartRequest({
        stdoutPath: lost.stdoutPath,
        stderrPath: lost.stderrPath,
      }),
      events: lostTransport,
      launchOwnedProcess: async () => lostOwner.process,
      directRawOptions: {
        openFile: async () => ({
          async write(_bytes, _offset, length) {
            return { bytesWritten: length };
          },
          async close() {
            lostCloseCalls += 1;
          },
        }),
      },
    });
    const lostRunning = lostRun.start();
    await waitFor(() => lostOwner.stdout.listenerCount('data') > 0);
    lostOwner.stdout.write(Buffer.from('trigger-unavailable'));
    await waitFor(() => lostOwner.stopCount === 1);
    lostOwner.rootExit.resolve({ exitCode: null, signal: 'SIGKILL' });
    lostOwner.rootClose.resolve();
    lostOwner.treeEmpty.resolve({ status: 'succeeded' });
    await waitFor(() => lostOwner.releaseCount === 1);
    lostOwner.releaseResult.resolve({ status: 'succeeded' });
    await expect(lostRunning).rejects.toThrow('ipc broken');
    expect(lostCloseCalls).toBe(1);
  });

  it('子进程 pipe 被背压暂停期间，取消与 hard timeout 仍立即停止进程树且不挂死或泄漏句柄', async () => {
    const runPausedStopCase = async (mode: 'cancel' | 'hard_timeout') => {
      const { stdoutPath, stderrPath } = await createTempArtifactDir();
      const owner = createFakeOwnedProcess();
      const delivered: CommandRunnerEventV1[] = [];
      const blockedWrite = deferred<void>();
      let closeCalls = 0;
      const persistedParts: Uint8Array[] = [];

      const directRawOptions: DirectRawPipeOutputOptions = {
        writerLimits: { highWaterBytes: 128 * 1024, lowWaterBytes: 64 * 1024 },
        openFile: async () => ({
          async write(bytes, offset, length) {
            await blockedWrite.promise;
            persistedParts.push(bytes.slice(offset, offset + length));
            return { bytesWritten: length };
          },
          async close() {
            closeCalls += 1;
          },
        }),
      };

      const run = createDisposablePipeCommandRun({
        request: createDirectRawStartRequest({
          stdoutPath,
          stderrPath,
          hardTimeoutMs: mode === 'hard_timeout' ? 25 : 60_000,
        }),
        events: createBoundedCommandRunnerEventTransport({
          send: async (event) => {
            delivered.push(event);
          },
        }),
        launchOwnedProcess: async () => owner.process,
        directRawOptions,
      });

      const running = run.start();
      await waitFor(() => delivered.some(event => event.kind === 'command_runner_started'));

      // 灌入 256 KiB 触发背压暂停，同时写盘卡在 blockedWrite
      const burstChunk = Buffer.alloc(64 * 1024, 0x42);
      for (let index = 0; index < 4; index += 1) {
        owner.stdout.write(burstChunk);
      }
      expect(owner.stdout.isPaused()).toBe(true);

      if (mode === 'cancel') {
        run.stop('user_cancelled');
        // 关键不变量：无需等待被暂停的 pipe 或阻塞写盘，进程树必须立即收到 stop！
        expect(owner.stopCount).toBe(1);
      } else {
        await waitFor(() => owner.stopCount === 1);
      }

      // 模拟内核因 SIGKILL 结束进程树并关闭 pipe 写端，同时放行待落盘写请求
      owner.rootExit.resolve({ exitCode: null, signal: 'SIGKILL' });
      owner.rootClose.resolve();
      owner.treeEmpty.resolve({ status: 'succeeded' });
      owner.stdout.end();
      owner.stderr.end();
      blockedWrite.resolve();

      await waitFor(() => owner.releaseCount === 1);
      owner.releaseResult.resolve({ status: 'succeeded' });
      await running;

      expect(closeCalls).toBe(1);
      const terminal = readTerminalEvent(delivered);
      expect(terminal.terminal).toMatchObject({
        outcome: 'execution_ended',
        termination_cause: mode === 'cancel' ? 'user_cancelled' : 'hard_timeout',
        output_drain: { status: 'complete' },
        tree_cleanup: { status: 'succeeded' },
        resource_release: { status: 'succeeded' },
      });
      if (terminal.output_sources?.mode !== 'pipe') throw new Error('expected pipe settlement');
      const written = Buffer.concat(persistedParts);
      expect(written.byteLength).toBe(4 * 64 * 1024);
      expect(terminal.output_sources.stdout.direct_raw_write).toEqual({
        status: 'persisted',
        inline_delivered_bytes: 4 * 64 * 1024,
        persisted_bytes: 4 * 64 * 1024,
        sha256: createHash('sha256').update(written).digest('hex'),
      });
    };

    await runPausedStopCase('cancel');
    await runPausedStopCase('hard_timeout');
  });

  it('finalize close() 失败时记录 stage=finalize 与精确 last_persisted_offset', async () => {
    const { stdoutPath, stderrPath } = await createTempArtifactDir();
    const owner = createFakeOwnedProcess();
    const delivered: CommandRunnerEventV1[] = [];
    const closeSpy = vi.fn(async () => {
      throw Object.assign(new Error('delayed flush I/O error'), { code: 'EIO' });
    });

    const run = createDisposablePipeCommandRun({
      request: createDirectRawStartRequest({ stdoutPath, stderrPath }),
      events: createBoundedCommandRunnerEventTransport({
        send: async (event) => {
          delivered.push(event);
        },
      }),
      launchOwnedProcess: async () => owner.process,
      directRawOptions: {
        openFile: async () => ({
          async write(_bytes, _offset, length) {
            return { bytesWritten: length };
          },
          close: closeSpy,
        }),
      },
    });

    const running = run.start();
    await waitFor(() => delivered.some(event => event.kind === 'command_runner_started'));
    owner.stdout.write(Buffer.from('close-failure-payload'));
    owner.stdout.end();
    owner.stderr.end();
    owner.rootExit.resolve({ exitCode: 0, signal: null });
    owner.rootClose.resolve();
    owner.treeEmpty.resolve({ status: 'succeeded' });
    await waitFor(() => owner.releaseCount === 1);
    owner.releaseResult.resolve({ status: 'succeeded' });
    await running;

    expect(closeSpy).toHaveBeenCalledTimes(1);
    const terminal = readTerminalEvent(delivered);
    if (terminal.output_sources?.mode !== 'pipe') throw new Error('expected pipe settlement');
    expect(terminal.output_sources.stdout.direct_raw_write).toMatchObject({
      status: 'failed',
      inline_delivered_bytes: 21,
      persisted_bytes: 21,
      failure: {
        code: 'io_failure',
        stage: 'finalize',
        last_persisted_offset: 21,
      },
    });
  });

  it('按需拉取的 16 MiB 流在慢盘下保持有界未落盘内存，且小事件突发受 inlineMaxEvents 约束并合并落盘', async () => {
    const { stdoutPath, stderrPath } = await createTempArtifactDir();
    const totalChunks = 256;
    const chunkSize = 64 * 1024;
    let producedChunks = 0;
    let producedBytes = 0;
    let persistedBytes = 0;
    let peakUnflushedBytes = 0;
    let pauseCount = 0;
    let resumeCount = 0;
    const expectedHash = createHash('sha256');

    const pullStdout = new Readable({
      highWaterMark: chunkSize,
      read() {
        if (producedChunks >= totalChunks) {
          this.push(null);
          return;
        }
        const chunk = Buffer.alloc(chunkSize, (producedChunks * 17 + 3) & 0xff);
        producedChunks += 1;
        producedBytes += chunk.byteLength;
        expectedHash.update(chunk);
        peakUnflushedBytes = Math.max(peakUnflushedBytes, producedBytes - persistedBytes);
        this.push(chunk);
      },
    });
    const originalPause = pullStdout.pause.bind(pullStdout);
    const originalResume = pullStdout.resume.bind(pullStdout);
    pullStdout.pause = () => {
      pauseCount += 1;
      return originalPause();
    };
    pullStdout.resume = () => {
      resumeCount += 1;
      return originalResume();
    };

    const stderr = new PassThrough();
    const rootExit = deferred<OwnedProcessRootExit>();
    const rootClose = deferred<void>();
    const treeEmpty = deferred<OwnedProcessTreeStopResult>();
    const releaseResult = deferred<OwnedProcessResourceReleaseResult>();
    let releaseCount = 0;
    const ownedProcess: OwnedPipeProcess = {
      stdout: pullStdout,
      stderr,
      rootExit: rootExit.promise,
      rootClose: rootClose.promise,
      treeEmpty: treeEmpty.promise,
      stopAndWaitForTreeEmpty: () => treeEmpty.promise,
      release() {
        releaseCount += 1;
        return releaseResult.promise;
      },
    };

    const delivered: CommandRunnerEventV1[] = [];
    const run = createDisposablePipeCommandRun({
      request: createDirectRawStartRequest({ stdoutPath, stderrPath }),
      events: createBoundedCommandRunnerEventTransport({
        send: async (event) => {
          delivered.push(event);
        },
      }),
      launchOwnedProcess: async () => ownedProcess,
      directRawOptions: {
        writerLimits: { highWaterBytes: 512 * 1024, lowWaterBytes: 256 * 1024 },
        openFile: async (filePath) => {
          const inner = await openDirectRawFileSafe(filePath);
          return {
            async write(bytes, offset, length, position) {
              // 模拟略慢的磁盘写入，确保背压稳定触发
              await new Promise<void>(resolve => setImmediate(resolve));
              const result = await inner.write(bytes, offset, length, position);
              persistedBytes += result.bytesWritten;
              return result;
            },
            close: () => inner.close(),
          };
        },
      },
    });

    const running = run.start();
    await waitFor(() => delivered.some(event => event.kind === 'command_runner_started'));
    stderr.end();
    rootExit.resolve({ exitCode: 0, signal: null });
    rootClose.resolve();
    treeEmpty.resolve({ status: 'succeeded' });
    await waitFor(() => releaseCount === 1);
    releaseResult.resolve({ status: 'succeeded' });
    await running;

    expect(pauseCount).toBeGreaterThanOrEqual(1);
    expect(resumeCount).toBeGreaterThanOrEqual(2);
    // 允许高水位 512 KiB + Readable 自身 1 个 64 KiB 缓冲块 + 调度抖动 1 块
    expect(peakUnflushedBytes).toBeLessThanOrEqual(768 * 1024);
    const terminal = readTerminalEvent(delivered);
    if (terminal.output_sources?.mode !== 'pipe') throw new Error('expected pipe settlement');
    expect(terminal.output_sources.stdout.direct_raw_write).toEqual({
      status: 'persisted',
      inline_delivered_bytes: DEFAULT_DIRECT_RAW_INLINE_IPC_MAX_BYTES,
      persisted_bytes: totalChunks * chunkSize,
      sha256: expectedHash.digest('hex'),
    });

    // 小事件突发：300 条 10 字节消息超过默认 256 事件上限后转 raw_spill_only，且写盘自动合并减少 syscall
    const small = await createTempArtifactDir();
    const smallOwner = createFakeOwnedProcess();
    const smallDelivered: CommandRunnerEventV1[] = [];
    let smallWriteSyscalls = 0;
    const smallRun = createDisposablePipeCommandRun({
      request: createDirectRawStartRequest({
        stdoutPath: small.stdoutPath,
        stderrPath: small.stderrPath,
      }),
      events: createBoundedCommandRunnerEventTransport({
        send: async (event) => {
          smallDelivered.push(event);
        },
      }),
      launchOwnedProcess: async () => smallOwner.process,
      directRawOptions: {
        openFile: async (filePath) => {
          const inner = await openDirectRawFileSafe(filePath);
          return {
            async write(bytes, offset, length, position) {
              smallWriteSyscalls += 1;
              return inner.write(bytes, offset, length, position);
            },
            close: () => inner.close(),
          };
        },
      },
    });
    const smallRunning = smallRun.start();
    await waitFor(() => smallDelivered.some(event => event.kind === 'command_runner_started'));
    const tinyLine = Buffer.from('012345678\n');
    for (let index = 0; index < 300; index += 1) {
      smallOwner.stdout.write(tinyLine);
    }
    smallOwner.stdout.end();
    smallOwner.stderr.end();
    smallOwner.rootExit.resolve({ exitCode: 0, signal: null });
    smallOwner.rootClose.resolve();
    smallOwner.treeEmpty.resolve({ status: 'succeeded' });
    await waitFor(() => smallOwner.releaseCount === 1);
    smallOwner.releaseResult.resolve({ status: 'succeeded' });
    await smallRunning;

    const smallTerminal = readTerminalEvent(smallDelivered);
    if (smallTerminal.output_sources?.mode !== 'pipe') throw new Error('expected pipe settlement');
    expect(smallTerminal.output_sources.stdout).toMatchObject({
      source_completion: 'complete',
      next_sequence: 256,
      observed_bytes: 3_000,
      direct_raw_write: {
        status: 'persisted',
        inline_delivered_bytes: 2_560,
        persisted_bytes: 3_000,
      },
    });
    expect(smallWriteSyscalls).toBeLessThan(10);
    expect((await fsp.readFile(small.stdoutPath)).byteLength).toBe(3_000);
  });

  it('溢写长跑命令在进程退出前按节流窗口持续回报 command_runner_raw_progress，且发送失败按 runtime_lost 收口', async () => {
    const { stdoutPath, stderrPath } = await createTempArtifactDir();
    const owner = createFakeOwnedProcess();
    const delivered: CommandRunnerEventV1[] = [];
    const run = createDisposablePipeCommandRun({
      request: createDirectRawStartRequest({ stdoutPath, stderrPath }),
      events: createBoundedCommandRunnerEventTransport({
        send: async (event) => {
          delivered.push(event);
        },
      }),
      launchOwnedProcess: async () => owner.process,
      directRawOptions: { progressIntervalMs: 15 },
    });

    const running = run.start();
    await waitFor(() => delivered.some(event => event.kind === 'command_runner_started'));

    // 模拟 120 × 6 KiB（720 KiB）分批输出后保持进程存活（类似后续 sleep）
    const lineSize = 6 * 1024;
    const totalLines = 120;
    const expectedTotalBytes = lineSize * totalLines;
    const linePayload = Buffer.alloc(lineSize, 0x78);
    linePayload[lineSize - 1] = 0x0a;
    for (let index = 0; index < totalLines; index += 1) {
      owner.stdout.write(linePayload);
      if (index % 20 === 19) {
        await new Promise<void>(resolve => setTimeout(resolve, 10));
      }
    }

    // 在 stdout.end() 与 rootExit 之前，trailing progress 必须把完整 720 KiB 偏移送到宿主！
    await waitFor(() => delivered.some(
      event => event.kind === 'command_runner_raw_progress'
        && event.channel === 'stdout'
        && event.persisted_bytes === expectedTotalBytes,
    ));

    const progressEvents = delivered.filter(
      (event): event is Extract<CommandRunnerEventV1, { readonly kind: 'command_runner_raw_progress' }> => (
        event.kind === 'command_runner_raw_progress' && event.channel === 'stdout'
      ),
    );
    expect(progressEvents.length).toBeGreaterThanOrEqual(2);
    expect(progressEvents.length).toBeLessThan(20);
    // 严格单调递增，且全部位于同流所有内联 output 帧之后
    let lastInlineIndex = -1;
    let firstProgressIndex = Number.POSITIVE_INFINITY;
    let inlineBytes = 0;
    for (let index = 0; index < delivered.length; index += 1) {
      const event = delivered[index];
      if (event?.kind === 'command_runner_output' && event.channel === 'stdout') {
        lastInlineIndex = index;
        inlineBytes += event.bytes.byteLength;
      } else if (event?.kind === 'command_runner_raw_progress' && event.channel === 'stdout') {
        firstProgressIndex = Math.min(firstProgressIndex, index);
      }
    }
    expect(firstProgressIndex).toBeGreaterThan(lastInlineIndex);
    for (let index = 0; index < progressEvents.length; index += 1) {
      const current = progressEvents[index]!;
      expect(current.persisted_bytes).toBeGreaterThan(inlineBytes);
      if (index > 0) {
        expect(current.persisted_bytes).toBeGreaterThan(progressEvents[index - 1]!.persisted_bytes);
      }
    }

    owner.stdout.end();
    owner.stderr.end();
    owner.rootExit.resolve({ exitCode: 0, signal: null });
    owner.rootClose.resolve();
    owner.treeEmpty.resolve({ status: 'succeeded' });
    await waitFor(() => owner.releaseCount === 1);
    owner.releaseResult.resolve({ status: 'succeeded' });
    await running;

    expect(delivered[delivered.length - 1]?.kind).toBe('command_runner_terminal');

    // 验证 raw_progress 发送失败触发 runtime_lost 且不泄漏文件句柄
    const broken = await createTempArtifactDir();
    const brokenOwner = createFakeOwnedProcess();
    let brokenCloseCalls = 0;
    const brokenRun = createDisposablePipeCommandRun({
      request: createDirectRawStartRequest({
        stdoutPath: broken.stdoutPath,
        stderrPath: broken.stderrPath,
      }),
      events: {
        offerOutput: () => ({ status: 'accepted' }),
        sendControl: async (event) => {
          if (event.kind === 'command_runner_raw_progress') {
            throw new Error('progress ipc failed');
          }
          if (event.kind === 'command_runner_terminal') {
            throw new Error('terminal ipc failed');
          }
        },
      },
      launchOwnedProcess: async () => brokenOwner.process,
      directRawOptions: {
        inlineMaxBytes: 1_024,
        progressIntervalMs: 0,
        openFile: async () => ({
          async write(_bytes, _offset, length) {
            return { bytesWritten: length };
          },
          async close() {
            brokenCloseCalls += 1;
          },
        }),
      },
    });
    const brokenRunning = brokenRun.start();
    await waitFor(() => brokenOwner.stdout.listenerCount('data') > 0);
    brokenOwner.stdout.write(Buffer.alloc(1_024, 0x61));
    brokenOwner.stdout.write(Buffer.alloc(1_024, 0x62));
    await waitFor(() => brokenOwner.stopCount === 1);
    brokenOwner.rootExit.resolve({ exitCode: null, signal: 'SIGKILL' });
    brokenOwner.rootClose.resolve();
    brokenOwner.treeEmpty.resolve({ status: 'succeeded' });
    await waitFor(() => brokenOwner.releaseCount === 1);
    brokenOwner.releaseResult.resolve({ status: 'succeeded' });
    await expect(brokenRunning).rejects.toThrow('terminal ipc failed');
    expect(brokenCloseCalls).toBe(1);
  });
});

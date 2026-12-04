import { execFile } from 'node:child_process';
import { constants, readSync, writeSync } from 'node:fs';
import { mkdtemp, open, rm, type FileHandle } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { promisify } from 'node:util';

import { SandboxManager } from '@anthropic-ai/sandbox-runtime';
import type {
  CommandPermissionLevel,
  ProcessInteractionActionV1,
} from '@app/schemas/commands';
import { spawn, type IPty } from 'node-pty';

import type {
  OwnedPipeProcessLaunchOptions,
  OwnedProcessResourceReleaseResult,
  OwnedProcessRootExit,
  OwnedProcessTreeStopResult,
} from '../../../../shared/process-runtime';
import type {
  OwnedPtyCommandProcess,
  OwnedPtyCommandProcessLaunch,
} from '../runner/definitions/ownedPtyCommandProcess';
import { OwnedPtyCommandProcessStartupCleanupError } from '../runner/definitions/ownedPtyCommandProcess';
import {
  isMacOsProcessGroupAlive,
  listMacOsProcessGroupMembers,
  signalMacOsProcessGroupIfAlive,
  waitForMacOsProcessGroupEmpty,
} from '../../local-process-runtime/macos';
import { prepareMacOsSeatbeltCommandInvocation } from './functions/createMacOsSeatbeltLaunch';

const execFileAsync = promisify(execFile);
const WATCHDOG_FORCE_DELAY_SECONDS = 0.4;
const WATCHDOG_FORCE_DELAY_MS = Math.round(WATCHDOG_FORCE_DELAY_SECONDS * 1_000);
const WATCHDOG_TREE_DEADLINE_MS = 1_500;
const DIRECT_KILL_TREE_DEADLINE_MS = 5_000;
const START_GATE_DEADLINE_MS = 5_000;
const RELEASE_DEADLINE_MS = 5_000;
const HANDSHAKE_INITIAL_POLL_MS = 1;
const HANDSHAKE_MAX_POLL_MS = 10;
const READY_FRAME_MAX_BYTES = 64;
const GRACE_NO_ROOT_INITIAL_WAIT_MS = 5;
const GRACE_ROOT_EXIT_WAIT_MS = 40;
const GRACE_POLL_INITIAL_MS = 15;
const GRACE_POLL_MAX_MS = 40;

const OWNED_PTY_WRAPPER = `
if [[ ! -x "$4" ]]; then
  exit 126
fi
exec 3<"$1"
{
  exec </dev/null >/dev/null 2>/dev/null
  trap '' TERM HUP
  zmodload zsh/system
  print -r -- "R\${sysparams[pid]}" >"$2"
  while IFS= read -r owner_cmd <&3; do
    case "$owner_cmd" in
      R) exit 0 ;;
      T) kill -TERM -$$ ;;
      K) kill -KILL -$$; exit 0 ;;
    esac
  done
  kill -TERM -$$
  /bin/sleep ${WATCHDOG_FORCE_DELAY_SECONDS}
  kill -KILL -$$
} &
exec 3<&-
if ! IFS= read -r owner_ready <"$3" || [[ "$owner_ready" != G ]]; then
  exit 125
fi
shift 3
exec "$@"
`;

export interface MacOsSandboxedOwnedPtyCommandProcessLaunch
  extends OwnedPtyCommandProcessLaunch {
  readonly permissionLevel: CommandPermissionLevel;
  readonly conversationRoot: string;
}

export class MacOsOwnedPtyCommandProcessLaunchError extends Error {
  readonly cause?: unknown;

  constructor(
    readonly stage: 'sandbox' | 'process_owner',
    message: string,
    options?: { readonly cause?: unknown },
  ) {
    super(message);
    this.name = 'MacOsOwnedPtyCommandProcessLaunchError';
    this.cause = options?.cause;
  }
}

interface Deferred<T> {
  readonly promise: Promise<T>;
  readonly settled: boolean;
  resolve(value: T): void;
}

function deferred<T>(): Deferred<T> {
  let settled = false;
  let resolvePromise: (value: T) => void = () => {};
  const promise = new Promise<T>((resolve) => {
    resolvePromise = resolve;
  });
  return {
    promise,
    get settled() {
      return settled;
    },
    resolve(value) {
      if (settled) return;
      settled = true;
      resolvePromise(value);
    },
  };
}

function toError(error: unknown, fallback: string): Error {
  return error instanceof Error ? error : new Error(fallback);
}

function isErrorCode(error: unknown, code: string): boolean {
  return error instanceof Error && 'code' in error && error.code === code;
}

function createAbortError(): Error {
  const error = new Error('macOS PTY process owner launch was aborted');
  error.name = 'AbortError';
  return error;
}

function delay(ms: number): Promise<void> {
  return new Promise<void>(resolve => setTimeout(resolve, ms));
}

async function waitUntilEither(promise: Promise<unknown>, timeoutMs: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      promise.catch(() => undefined),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function waitWithin<T>(
  promise: Promise<T>,
  deadlineMs: number,
  timeoutMessage: string,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(timeoutMessage)), deadlineMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function createOwnerFifos(): Promise<{
  readonly root: string;
  readonly ownerPath: string;
  readonly readyPath: string;
  readonly gatePath: string;
}> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'linnya-command-pty-'));
  const ownerPath = path.join(root, 'owner.fifo');
  const readyPath = path.join(root, 'ready.fifo');
  const gatePath = path.join(root, 'gate.fifo');
  try {
    await execFileAsync('/usr/bin/mkfifo', ['-m', '600', ownerPath, readyPath, gatePath]);
    return { root, ownerPath, readyPath, gatePath };
  } catch (error) {
    await rm(root, { recursive: true, force: true });
    throw error;
  }
}

async function openStartGateWriter(
  gatePath: string,
  abortSignal?: AbortSignal,
): Promise<FileHandle> {
  const deadline = Date.now() + START_GATE_DEADLINE_MS;
  let pollMs = HANDSHAKE_INITIAL_POLL_MS;
  while (Date.now() < deadline) {
    if (abortSignal?.aborted) throw createAbortError();
    try {
      return await open(gatePath, constants.O_WRONLY | constants.O_NONBLOCK);
    } catch (error) {
      if (!isErrorCode(error, 'ENXIO')) throw error;
    }
    await delay(pollMs);
    pollMs = Math.min(pollMs * 2, HANDSHAKE_MAX_POLL_MS);
  }
  throw new Error('macOS PTY owner did not reach its start gate');
}

/**
 * watchdog 在隔离 stdio 并安装 `trap '' TERM HUP` 后才会写出 `R<watchdog pid>\n`。
 * 宿主校验完整帧后才释放 start gate，既拿到 watchdog PID，也消除 SIGHUP 竞态窗口。
 */
async function readReadyWatchdogPid(
  readyReader: FileHandle,
  processGroupId: number,
  abortSignal?: AbortSignal,
): Promise<number> {
  const deadline = Date.now() + START_GATE_DEADLINE_MS;
  const scratch = Buffer.alloc(READY_FRAME_MAX_BYTES);
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  let pollMs = HANDSHAKE_INITIAL_POLL_MS;

  while (Date.now() < deadline) {
    if (abortSignal?.aborted) throw createAbortError();
    try {
      const bytesRead = readSync(readyReader.fd, scratch, 0, scratch.length, null);
      if (bytesRead > 0) {
        totalBytes += bytesRead;
        if (totalBytes > READY_FRAME_MAX_BYTES) {
          throw new Error('macOS PTY owner returned an oversized readiness frame');
        }
        chunks.push(Buffer.from(scratch.subarray(0, bytesRead)));
        const raw = Buffer.concat(chunks).toString('latin1');
        if (raw.includes('\n')) {
          const match = /^R([1-9][0-9]*)\n$/u.exec(raw);
          const watchdogPid = match ? Number(match[1]) : Number.NaN;
          if (!Number.isSafeInteger(watchdogPid) || watchdogPid === processGroupId) {
            throw new Error('macOS PTY owner returned an invalid readiness frame');
          }
          return watchdogPid;
        }
        continue;
      }
    } catch (error) {
      if (!isErrorCode(error, 'EAGAIN')) throw error;
    }
    await delay(pollMs);
    pollMs = Math.min(pollMs * 2, HANDSHAKE_MAX_POLL_MS);
  }
  throw new Error('macOS PTY owner did not report its watchdog readiness frame');
}

async function waitForOwnerHandshakeBeforeTerminal(input: {
  readonly gatePath: string;
  readonly readyReader: FileHandle;
  readonly processGroupId: number;
  readonly owner: OwnedPtyCommandProcess;
  readonly abortSignal?: AbortSignal;
}): Promise<{ readonly gateWriter: FileHandle; readonly watchdogPid: number }> {
  const handshakeAbort = new AbortController();
  const abortFromCaller = (): void => handshakeAbort.abort();
  input.abortSignal?.addEventListener('abort', abortFromCaller, { once: true });
  if (input.abortSignal?.aborted) handshakeAbort.abort();

  const gateWriterPromise = openStartGateWriter(input.gatePath, handshakeAbort.signal);
  const watchdogPidPromise = readReadyWatchdogPid(
    input.readyReader,
    input.processGroupId,
    handshakeAbort.signal,
  );
  try {
    return await Promise.race([
      Promise.all([gateWriterPromise, watchdogPidPromise]).then(
        ([gateWriter, watchdogPid]) => ({ gateWriter, watchdogPid }),
      ),
      input.owner.rootExit.then((exit) => {
        throw new Error(
          `macOS PTY process owner exited before its start gate: code=${String(exit.exitCode)}`,
        );
      }),
      input.owner.backendFailure.then((error) => {
        throw error;
      }),
    ]);
  } catch (error) {
    handshakeAbort.abort();
    // poll 可能恰在 root exit 或另一路失败前打开 gate writer；此时也必须关闭，
    // 不能让迟到 gate handle 延长启动失败的资源生命周期。
    await Promise.allSettled([
      gateWriterPromise.then(writer => writer.close()),
      watchdogPidPromise,
    ]);
    throw error;
  } finally {
    input.abortSignal?.removeEventListener('abort', abortFromCaller);
  }
}

async function prepareInvocation(
  launch: MacOsSandboxedOwnedPtyCommandProcessLaunch,
  abortSignal?: AbortSignal,
): Promise<{
  readonly executablePath: string;
  readonly argv: readonly string[];
  readonly environment: Readonly<Record<string, string>>;
  readonly sandboxed: boolean;
}> {
  return prepareMacOsSeatbeltCommandInvocation({
    executablePath: launch.executablePath,
    argv: launch.argv,
    environment: launch.environment,
    permissionLevel: launch.permissionLevel,
    conversationRoot: launch.conversationRoot,
    // PTY 在 sandbox-exec 外创建并不够：交互 CLI 仍要对 slave TTY 执行
    // termios ioctl。没有这项时 isTTY 为真，但 readline/raw mode 会报 EPERM。
    allowPty: true,
    abortSignal,
  });
}

function createTerminalReadable(input: {
  readonly pty: IPty;
  readonly rootExit: Deferred<OwnedProcessRootExit>;
  readonly backendFailure: Deferred<Error>;
  readonly onRootExit: () => void;
}): { readonly stream: Readable; readonly dispose: () => void } {
  let ended = false;
  let disposed = false;
  const stream = new Readable({
    read() {
      input.pty.resume();
    },
  });
  const fail = (error: Error): void => {
    input.backendFailure.resolve(error);
    // backendFailure 是正式错误通道；Readable 在交给 runner 前尚未必有 error listener。
    // 这里只结束 transcript，避免同一个平台错误再变成未处理的 stream error。
    if (!ended) {
      ended = true;
      stream.destroy();
    }
  };
  input.pty.on('error', fail);
  const dataDisposable = input.pty.onData((data: unknown) => {
    if (!Buffer.isBuffer(data)) {
      fail(new Error('macOS node-pty delivered non-byte terminal transcript'));
      return;
    }
    if (!stream.push(Buffer.from(data))) input.pty.pause();
  });
  const exitDisposable = input.pty.onExit((event) => {
    input.rootExit.resolve({
      exitCode: event.exitCode,
      signal: event.signal && event.signal > 0 ? `signal:${event.signal}` : null,
    });
    input.onRootExit();
    if (!ended) {
      ended = true;
      stream.push(null);
    }
  });
  return {
    stream,
    dispose() {
      if (disposed) return;
      disposed = true;
      dataDisposable.dispose();
      exitDisposable.dispose();
      input.pty.removeListener('error', fail);
      if (!ended) {
        ended = true;
        stream.destroy();
      }
    },
  };
}

type GraceWatchdogWaitOutcome =
  | 'empty'
  | 'only_watchdog'
  | 'grace_expired'
  | 'listing_failed';

async function waitForOnlyWatchdogRemaining(input: {
  readonly processGroupId: number;
  readonly watchdogPid: number;
  readonly deadline: number;
  readonly rootExitPromise?: Promise<OwnedProcessRootExit>;
}): Promise<GraceWatchdogWaitOutcome> {
  const initialRemaining = input.deadline - Date.now();
  if (initialRemaining > 0) {
    if (input.rootExitPromise) {
      await waitUntilEither(input.rootExitPromise, Math.min(GRACE_ROOT_EXIT_WAIT_MS, initialRemaining));
    } else {
      await delay(Math.min(GRACE_NO_ROOT_INITIAL_WAIT_MS, initialRemaining));
    }
  }

  let pollMs = GRACE_POLL_INITIAL_MS;
  while (true) {
    if (!isMacOsProcessGroupAlive(input.processGroupId)) {
      return 'empty';
    }
    const members = await listMacOsProcessGroupMembers(input.processGroupId);
    if (members === null) {
      return 'listing_failed';
    }
    if (members.length === 0) {
      return 'empty';
    }
    if (members.every(pid => pid === input.watchdogPid)) {
      return 'only_watchdog';
    }
    const remaining = input.deadline - Date.now();
    if (remaining <= 0) {
      return 'grace_expired';
    }
    await delay(Math.min(pollMs, remaining));
    pollMs = Math.min(pollMs * 2, GRACE_POLL_MAX_MS);
  }
}

function createOwnedProcess(input: {
  readonly pty: IPty;
  readonly processGroupId: number;
  readonly ownerWriter: FileHandle;
  readonly resourceRoot: string;
  readonly sandboxed: boolean;
  readonly options: OwnedPipeProcessLaunchOptions;
}): {
  readonly process: OwnedPtyCommandProcess;
  setWatchdogPid(pid: number): void;
} {
  const rootExit = deferred<OwnedProcessRootExit>();
  const backendFailure = deferred<Error>();
  const treeEmpty = deferred<OwnedProcessTreeStopResult>();
  let watchdogPid: number | undefined;
  let rootExited = false;
  let rootExitMembersPromise: Promise<readonly number[] | null> | undefined;
  let ownerWriterClosed = false;
  let acceptingInput = true;
  let stopPromise: Promise<OwnedProcessTreeStopResult> | undefined;
  let releasePromise: Promise<OwnedProcessResourceReleaseResult> | undefined;

  function writeOwnerCommand(command: 'R\n' | 'T\n' | 'K\n'): boolean {
    if (ownerWriterClosed) return false;
    try {
      writeSync(input.ownerWriter.fd, Buffer.from(command));
      return true;
    } catch {
      return false;
    }
  }

  async function closeOwnerWriter(): Promise<void> {
    if (ownerWriterClosed) return;
    ownerWriterClosed = true;
    await input.ownerWriter.close();
  }

  function startRootExitMemberProbe(): Promise<readonly number[] | null> {
    if (!rootExitMembersPromise) {
      rootExitMembersPromise = isMacOsProcessGroupAlive(input.processGroupId)
        ? listMacOsProcessGroupMembers(input.processGroupId)
        : Promise.resolve([]);
    }
    return rootExitMembersPromise;
  }

  async function waitForGroupEmptyWithKillFallback(): Promise<void> {
    if (!await waitForMacOsProcessGroupEmpty(
      input.processGroupId,
      WATCHDOG_TREE_DEADLINE_MS,
    )) {
      signalMacOsProcessGroupIfAlive(input.processGroupId, 'SIGKILL');
      if (!await waitForMacOsProcessGroupEmpty(
        input.processGroupId,
        DIRECT_KILL_TREE_DEADLINE_MS,
      )) {
        throw new Error(
          `macOS PTY process group ${input.processGroupId} did not become empty`,
        );
      }
    }
  }

  function stopAndWaitForTreeEmpty(): Promise<OwnedProcessTreeStopResult> {
    if (stopPromise) return stopPromise;
    acceptingInput = false;
    stopPromise = (async () => {
      try {
        if (!isMacOsProcessGroupAlive(input.processGroupId)) {
          await closeOwnerWriter();
          return { status: 'succeeded' as const };
        }

        const currentWatchdogPid = watchdogPid;
        if (currentWatchdogPid === undefined) {
          // 尚未收到可信 watchdog ready 帧（如启动失败回滚）：保持保守 EOF 路径。
          await closeOwnerWriter();
          await waitForGroupEmptyWithKillFallback();
          return { status: 'succeeded' as const };
        }

        if (rootExited) {
          const members = await startRootExitMemberProbe();
          if (members === null) {
            await closeOwnerWriter();
            await waitForGroupEmptyWithKillFallback();
            return { status: 'succeeded' as const };
          }
          if (members.every(pid => pid === currentWatchdogPid)) {
            writeOwnerCommand('R\n');
            await closeOwnerWriter();
            await waitForGroupEmptyWithKillFallback();
            return { status: 'succeeded' as const };
          }
          // 仍有后代存活（例如 nohup 后台进程）：走协同 TERM -> 快退或宽限后 KILL。
        }

        // 先保持 owner FIFO 打开再发送 T，使 Utility 若在宽限期内意外崩溃仍能由 EOF 触发
        // watchdog 自主 TERM -> 0.4s -> KILL 生命线。
        if (!writeOwnerCommand('T\n')) {
          await closeOwnerWriter();
          await waitForGroupEmptyWithKillFallback();
          return { status: 'succeeded' as const };
        }

        const graceOutcome = await waitForOnlyWatchdogRemaining({
          processGroupId: input.processGroupId,
          watchdogPid: currentWatchdogPid,
          deadline: Date.now() + WATCHDOG_FORCE_DELAY_MS,
          rootExitPromise: rootExited ? undefined : rootExit.promise,
        });

        if (graceOutcome === 'empty') {
          await closeOwnerWriter();
          return { status: 'succeeded' as const };
        }
        if (graceOutcome === 'only_watchdog') {
          writeOwnerCommand('R\n');
          await closeOwnerWriter();
          await waitForGroupEmptyWithKillFallback();
          return { status: 'succeeded' as const };
        }
        if (graceOutcome === 'listing_failed') {
          await closeOwnerWriter();
          await waitForGroupEmptyWithKillFallback();
          return { status: 'succeeded' as const };
        }

        // 宽限期满仍有后代存活（例如忽略 SIGTERM）：通知 watchdog 立即对整组发送 SIGKILL。
        writeOwnerCommand('K\n');
        await closeOwnerWriter();
        await waitForGroupEmptyWithKillFallback();
        return { status: 'succeeded' as const };
      } catch (error) {
        await closeOwnerWriter().catch(() => undefined);
        return {
          status: 'failed' as const,
          error: toError(error, 'macOS PTY process tree cleanup failed'),
        };
      }
    })();
    void stopPromise.then(result => treeEmpty.resolve(result));
    return stopPromise;
  }

  const terminal = createTerminalReadable({
    pty: input.pty,
    rootExit,
    backendFailure,
    onRootExit() {
      rootExited = true;
      if (stopPromise) return;
      if (watchdogPid !== undefined) {
        void startRootExitMemberProbe();
      }
      void stopAndWaitForTreeEmpty();
    },
  });

  function release(): Promise<OwnedProcessResourceReleaseResult> {
    if (releasePromise) return releasePromise;
    releasePromise = (async () => {
      try {
        const stopped = await stopAndWaitForTreeEmpty();
        if (stopped.status === 'failed') throw stopped.error;
        await waitWithin(
          rootExit.promise,
          RELEASE_DEADLINE_MS,
          'macOS PTY root/terminal did not close after tree cleanup',
        );
        await rm(input.resourceRoot, { recursive: true, force: true });
        if (input.sandboxed) await SandboxManager.reset();
        return { status: 'succeeded' as const };
      } catch (error) {
        return {
          status: 'failed' as const,
          error: toError(error, 'macOS PTY resource release failed'),
        };
      } finally {
        // release 已经接管 terminal 的最终所有权。即使树清理、deadline 或 sandbox reset
        // 失败，也不能把 node-pty listener、Readable 和 AbortSignal listener 留给宿主。
        terminal.dispose();
        input.options.abortSignal?.removeEventListener('abort', stopAfterAbort);
      }
    })();
    void releasePromise.then((result) => {
      // reset/deadline 等失败可能在资源所有权未被消耗时恢复；不能用旧 Promise 永久锁死
      // release。terminal.dispose 是幂等的，重试不会重新开放输入或 transcript。
      if (result.status === 'failed') releasePromise = undefined;
    });
    return releasePromise;
  }

  void backendFailure.promise.then(() => stopAndWaitForTreeEmpty());
  const stopAfterAbort = (): void => {
    void stopAndWaitForTreeEmpty();
  };
  input.options.abortSignal?.addEventListener('abort', stopAfterAbort, { once: true });
  if (input.options.abortSignal?.aborted) stopAfterAbort();

  const process: OwnedPtyCommandProcess = Object.freeze({
    terminal: terminal.stream,
    rootExit: rootExit.promise,
    treeEmpty: treeEmpty.promise,
    backendFailure: backendFailure.promise,
    async interact(action: ProcessInteractionActionV1): Promise<void> {
      if (!acceptingInput) throw new Error('macOS PTY input is closed');
      try {
        switch (action.type) {
          case 'write':
            input.pty.write(action.input);
            return;
          case 'submit':
            input.pty.write(`${action.input}\r`);
            return;
          case 'eof':
            input.pty.write('\x04');
            return;
          case 'resize':
            input.pty.resize(action.columns, action.rows);
            return;
        }
      } catch (error) {
        const failure = toError(error, 'macOS PTY interaction failed');
        backendFailure.resolve(failure);
        throw failure;
      }
    },
    stopAndWaitForTreeEmpty,
    release,
  });

  return {
    process,
    setWatchdogPid(pid: number) {
      watchdogPid = pid;
    },
  };
}

async function failAfterOwnerAdmission(input: {
  readonly owner: OwnedPtyCommandProcess;
  readonly readyReader?: FileHandle;
  readonly gateWriter?: FileHandle;
  readonly originalError: unknown;
}): Promise<never> {
  let launchError = input.originalError;
  try {
    await input.readyReader?.close();
  } catch (readyError) {
    launchError = {
      launchError,
      readyCloseError: readyError,
    };
  }
  try {
    await input.gateWriter?.close();
  } catch (gateError) {
    launchError = {
      launchError,
      gateCloseError: gateError,
    };
  }
  const treeCleanup = await input.owner.stopAndWaitForTreeEmpty();
  const resourceRelease = await input.owner.release();
  throw new OwnedPtyCommandProcessStartupCleanupError(
    'macOS PTY process owner failed before delivery',
    treeCleanup,
    resourceRelease,
    { cause: launchError },
  );
}

async function cleanupBeforeOwnerAdmission(input: {
  readonly resourcesRoot?: string;
  readonly ownerWriter?: FileHandle;
  readonly readyReader?: FileHandle;
  readonly gateWriter?: FileHandle;
  readonly pty?: IPty;
  readonly sandboxed: boolean;
}): Promise<readonly Error[]> {
  const failures: Error[] = [];
  const attempt = async (operation: () => void | Promise<void>, message: string): Promise<void> => {
    try {
      await operation();
    } catch (error) {
      failures.push(toError(error, message));
    }
  };
  await attempt(() => input.gateWriter?.close(), 'macOS PTY start gate cleanup failed');
  await attempt(() => input.readyReader?.close(), 'macOS PTY readiness channel cleanup failed');
  await attempt(() => input.ownerWriter?.close(), 'macOS PTY owner channel cleanup failed');
  if (input.pty) {
    const pty = input.pty;
    await attempt(() => pty.kill('SIGKILL'), 'macOS PTY backend cleanup failed');
  }
  if (input.resourcesRoot) {
    const resourcesRoot = input.resourcesRoot;
    await attempt(
      () => rm(resourcesRoot, { recursive: true, force: true }),
      'macOS PTY temporary resource cleanup failed',
    );
  }
  if (input.sandboxed) {
    await attempt(() => SandboxManager.reset(), 'macOS PTY sandbox reset failed');
  }
  return failures;
}

/**
 * node-pty 会在 forkpty child 中关闭继承 fd，所以不能复用普通 pipe 的匿名 owner fd。
 * 这里用本次唯一 FIFO 作为内核生命线：watchdog 屏蔽 TERM/HUP 并回报自身 PID，
 * utility 崩溃（EOF）由 watchdog 自主 TERM -> 0.4s -> KILL 回收冻结 PGID；正常退出与
 * 协同取消则可在只剩 watchdog 时立即发 R 解除，不空等宽限期。
 */
export async function createMacOsSandboxedOwnedPtyCommandProcess(
  launch: MacOsSandboxedOwnedPtyCommandProcessLaunch,
  options: OwnedPipeProcessLaunchOptions = {},
): Promise<OwnedPtyCommandProcess> {
  if (process.platform !== 'darwin') {
    throw new MacOsOwnedPtyCommandProcessLaunchError(
      'process_owner',
      'macOS PTY process owner cannot run on another platform',
    );
  }
  if (options.abortSignal?.aborted) throw createAbortError();

  let invocation: Awaited<ReturnType<typeof prepareInvocation>>;
  try {
    invocation = await prepareInvocation(launch, options.abortSignal);
  } catch (error) {
    try {
      await SandboxManager.reset();
    } catch (resetError) {
      throw new MacOsOwnedPtyCommandProcessLaunchError(
        'sandbox',
        'macOS PTY sandbox preparation and reset both failed',
        { cause: { preparationError: error, resetError } },
      );
    }
    throw new MacOsOwnedPtyCommandProcessLaunchError(
      'sandbox',
      'macOS PTY sandbox preparation failed',
      { cause: error },
    );
  }

  let resources: Awaited<ReturnType<typeof createOwnerFifos>> | undefined;
  let ownerWriter: FileHandle | undefined;
  let readyReader: FileHandle | undefined;
  let gateWriter: FileHandle | undefined;
  let pty: IPty | undefined;
  let ownerController: ReturnType<typeof createOwnedProcess> | undefined;
  try {
    resources = await createOwnerFifos();
    ownerWriter = await open(
      resources.ownerPath,
      constants.O_RDWR | constants.O_NONBLOCK,
    );
    readyReader = await open(
      resources.readyPath,
      constants.O_RDWR | constants.O_NONBLOCK,
    );
    if (options.abortSignal?.aborted) throw createAbortError();
    pty = spawn('/bin/zsh', [
      '-f',
      '-c',
      OWNED_PTY_WRAPPER,
      'linnya-command-pty-owner',
      resources.ownerPath,
      resources.readyPath,
      resources.gatePath,
      invocation.executablePath,
      ...invocation.argv,
    ], {
      cols: launch.terminalSize.columns,
      rows: launch.terminalSize.rows,
      cwd: launch.cwd,
      env: { ...invocation.environment, TERM: 'xterm-256color' },
      encoding: null,
    });
    if (!Number.isSafeInteger(pty.pid) || pty.pid <= 0) {
      throw new Error('macOS node-pty did not return a valid process-group identity');
    }
    // spawn 后不跨过任何 await 就建立 backend error/output/exit 观察，避免用户命令
    // 尚未放行时已经失败，却没有 owner 能完成整树清理与资源结算。
    ownerController = createOwnedProcess({
      pty,
      processGroupId: pty.pid,
      ownerWriter,
      resourceRoot: resources.root,
      sandboxed: invocation.sandboxed,
      options,
    });
    const handshake = await waitForOwnerHandshakeBeforeTerminal({
      gatePath: resources.gatePath,
      readyReader,
      processGroupId: pty.pid,
      owner: ownerController.process,
      abortSignal: options.abortSignal,
    });
    gateWriter = handshake.gateWriter;
    ownerController.setWatchdogPid(handshake.watchdogPid);
    await readyReader.close();
    readyReader = undefined;
    if (options.abortSignal?.aborted) throw createAbortError();
    // watchdog 已完成 ready 回报且 gate 已打开后，路径本身不再有生命周期价值。
    // 放行前立即 unlink，Utility 即使随后 SIGKILL 也不会在 /tmp 留下孤儿目录；
    // 已打开的内核 channel 会继续工作，且其他进程无法再通过路径加入生命线。
    await rm(resources.root, { recursive: true, force: true });
    // 两个 byte 的同步可信 gate 写入不能与 AbortSignal callback 交错；返回后用户命令
    // 才可能 exec，之后的 owner end 按正常整树停止处理。
    writeSync(gateWriter.fd, Buffer.from('G\n'));
    await gateWriter.close();
    gateWriter = undefined;
    return ownerController.process;
  } catch (error) {
    if (ownerController) {
      return failAfterOwnerAdmission({
        owner: ownerController.process,
        readyReader,
        gateWriter,
        originalError: error,
      });
    }
    const cleanupFailures = await cleanupBeforeOwnerAdmission({
      resourcesRoot: resources?.root,
      ownerWriter,
      readyReader,
      gateWriter,
      pty,
      sandboxed: invocation.sandboxed,
    });
    throw new MacOsOwnedPtyCommandProcessLaunchError(
      'process_owner',
      'macOS PTY process owner launch failed',
      {
        cause: cleanupFailures.length === 0
          ? error
          : { launchError: error, cleanupFailures },
      },
    );
  }
}

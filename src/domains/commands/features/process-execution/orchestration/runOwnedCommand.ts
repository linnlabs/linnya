import { StringDecoder } from 'node:string_decoder';
import type { LaunchOwnedPipeProcess, OwnedPipeProcessLaunch } from 'src/shared/process-runtime';

import { OwnedPipeProcessStartupCleanupError } from 'src/shared/process-runtime';
import { OwnedCommandCleanupError, type StopCause } from '../definitions/ownedCommandCleanup';

type Outcome =
  | { kind: StopCause | 'observation_failed' }
  | { kind: 'exited'; exit_code: number; stderr?: string }
  | { kind: 'killed_by_signal'; signal: string; stderr?: string };

/** 使用平台已有的进程组或 Job。调用方已经冻结工作目录、权限和参数，不经过 shell 拼接。 */
export async function runOwnedCommand(input: {
  launch: LaunchOwnedPipeProcess;
  spec: OwnedPipeProcessLaunch;
  timeoutMs: number;
  signal: AbortSignal;
}): Promise<Outcome> {
  const child = await input.launch(input.spec, { abortSignal: input.signal }).catch((error: unknown) => {
    if (error instanceof OwnedPipeProcessStartupCleanupError) {
      throw new OwnedCommandCleanupError(error.treeCleanup, error.resourceRelease, input.signal.aborted ? 'interrupted' : undefined);
    }
    throw error;
  });
  let observationFailed = false;
  let stopped: StopCause | undefined;
  let stopping: ReturnType<typeof child.stopAndWaitForTreeEmpty> | undefined;
  let outputBytes = 0;
  let diagnostic = '';
  // 一个汉字可能被拆在两段输出里，逐段解码会变成乱码。
  const decoder = new StringDecoder('utf8');
  const stop = (cause: StopCause) => {
    if (stopped) return;
    stopped = cause;
    stopping ??= child.stopAndWaitForTreeEmpty();
  };
  const onAbort = () => stop('interrupted');
  const timer = setTimeout(() => stop('timed_out'), input.timeoutMs);
  const count = (chunk: Buffer) => {
    outputBytes += chunk.length;
    if (outputBytes > 1024 * 1024) stop('output_limit_exceeded');
  };
  // 原生观察器失败会同时拒绝 rootExit、关闭输出流。此时进程已启动，仍要收树并归还资源。
  const onObservationFailure = () => {
    observationFailed = true;
    stopping ??= child.stopAndWaitForTreeEmpty();
    return null;
  };
  child.stdout.once('error', onObservationFailure);
  child.stderr.once('error', onObservationFailure);
  child.stdout.on('data', count);
  child.stderr.on('data', (chunk: Buffer) => {
    count(chunk);
    // 退出时保留末尾的错误摘要，正常输出不能用作数据写入凭证。
    diagnostic = (diagnostic + decoder.write(chunk)).slice(-2048);
  });
  input.signal.addEventListener('abort', onAbort, { once: true });
  if (input.signal.aborted) onAbort();
  const exit = await child.rootExit.catch(onObservationFailure);
  const tree = await (stopping ??= child.stopAndWaitForTreeEmpty());
  if (tree.status === 'succeeded') await child.rootClose.catch(onObservationFailure);
  clearTimeout(timer);
  input.signal.removeEventListener('abort', onAbort);
  const release = await child.release();
  if (tree.status === 'failed' || release.status === 'failed') {
    throw new OwnedCommandCleanupError(tree, release, stopped, exit);
  }
  if (!exit || observationFailed) return { kind: 'observation_failed' };
  if (stopped) return { kind: stopped };
  const stderr = diagnostic ? { stderr: diagnostic } : {};
  if (exit.exitCode !== null) {
    return { kind: 'exited', exit_code: exit.exitCode, ...(exit.exitCode !== 0 && stderr) };
  }
  // 不是这里停的：进程自己崩溃，或被系统、别的程序结束。调用方要按失败处理。
  if (exit.signal === null) return { kind: 'observation_failed' };
  return { kind: 'killed_by_signal', signal: exit.signal, ...stderr };
}

import type { LaunchOwnedPipeProcess, OwnedPipeProcessLaunch } from 'src/shared/process-runtime';

type StopCause = 'timed_out' | 'interrupted' | 'output_limit_exceeded';
type Outcome = { kind: StopCause } | { kind: 'exited'; exit_code: number; stderr?: string };

/** 使用平台已有的进程组或 Job。调用方已经冻结工作目录、权限和参数，不经过 shell 拼接。 */
export async function runOwnedCommand(input: {
  launch: LaunchOwnedPipeProcess;
  spec: OwnedPipeProcessLaunch;
  timeoutMs: number;
  signal: AbortSignal;
}): Promise<Outcome> {
  const child = await input.launch(input.spec, { abortSignal: input.signal });
  let stopped: StopCause | undefined;
  let stopping: ReturnType<typeof child.stopAndWaitForTreeEmpty> | undefined;
  let outputBytes = 0;
  let diagnostic = '';
  const stop = (cause: StopCause) => {
    if (stopped) return;
    stopped = cause;
    stopping = child.stopAndWaitForTreeEmpty();
  };
  const onAbort = () => stop('interrupted');
  const timer = setTimeout(() => stop('timed_out'), input.timeoutMs);
  const count = (chunk: Buffer) => {
    outputBytes += chunk.length;
    if (outputBytes > 1024 * 1024) stop('output_limit_exceeded');
  };
  child.stdout.on('data', count);
  child.stderr.on('data', (chunk: Buffer) => {
    count(chunk);
    // 退出时保留末尾的错误摘要，正常输出不能用作数据写入凭证。
    diagnostic = (diagnostic + chunk.toString('utf8')).slice(-2048);
  });
  input.signal.addEventListener('abort', onAbort, { once: true });
  if (input.signal.aborted) onAbort();
  try {
    const exit = await child.rootExit;
    const tree = await (stopping ?? child.stopAndWaitForTreeEmpty());
    if (tree.status === 'failed') throw tree.error;
    await child.rootClose;
    if (stopped) return { kind: stopped };
    if (exit.exitCode === null) return { kind: 'interrupted' };
    return {
      kind: 'exited',
      exit_code: exit.exitCode,
      ...(exit.exitCode !== 0 && diagnostic ? { stderr: diagnostic } : {}),
    };
  } finally {
    clearTimeout(timer);
    input.signal.removeEventListener('abort', onAbort);
    const release = await child.release();
    if (release.status === 'failed') throw release.error;
  }
}

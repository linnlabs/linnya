import { Worker, type WorkerOptions } from 'node:worker_threads';

/** 调用方不能自行决定 stdio：两项由本入口固定接到诊断流。 */
export type DiagnosticOutputWorkerOptions = Omit<WorkerOptions, 'stdout' | 'stderr'>;

/**
 * App Server 中创建 Node Worker 的唯一入口。
 *
 * 为什么：App Server 的 stdout 只承载控制协议 JSONL 帧，appServerProcessEntry 只把主线程 console 改到
 * stderr；Node 默认把 Worker 的 stdout 接到父线程 process.stdout，Worker 或其依赖打印一行就会让父进程
 * 按协议错误关闭整个后台。这里固定 `stdout: true` 并转到 stderr，Worker 的输出只进入诊断流。
 * 新增 Worker 不要直接 `new Worker`（ESLint 会拦），一律经这里创建。
 */
export function createDiagnosticOutputWorker(
  filename: string | URL,
  options: DiagnosticOutputWorkerOptions = {},
): Worker {
  const worker = new Worker(filename, { ...options, stdout: true, stderr: true });
  worker.stdout.pipe(process.stderr, { end: false });
  worker.stderr.pipe(process.stderr, { end: false });
  return worker;
}

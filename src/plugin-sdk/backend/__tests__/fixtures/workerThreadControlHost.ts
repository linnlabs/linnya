/**
 * 最小 App Server 子进程：与正式入口一样先把 console 固定到 stderr，stdout 只交给控制协议；
 * 在 ready 之前经插件入口起一个会打印的线程，ready 帧要等线程结束后才写出。
 */
import { Console } from 'node:console';

Object.defineProperty(globalThis, 'console', {
  configurable: false,
  enumerable: true,
  writable: false,
  value: new Console({ stdout: process.stderr, stderr: process.stderr }),
});

const { runAppServerControlHost } = await import('../../../../app-hosts/linnya/app-server-control');
const { createPluginWorkerThread } = await import('../../workerThread');

const workerPath = process.argv[2];
if (!workerPath) throw new Error('缺少 Worker 路径参数');

const worker = createPluginWorkerThread(workerPath, { name: 'noisy-plugin-thread' });
const threadFinished = new Promise<void>((resolve, reject) => {
  worker.once('error', reject);
  worker.once('exit', exitCode => {
    if (exitCode === 0) resolve();
    else reject(new Error(`线程退出码 ${exitCode}`));
  });
});

const host = runAppServerControlHost({
  describeStartupFailure: () => ({ reason: 'unknown', code: null, migration_from_version: null }),
  input: process.stdin,
  output: process.stdout,
  daemonEpoch: 'worker-thread-stdio',
  lifecycle: {
    ready: threadFinished.then(() => ({
      applicationVersion: '0.0.0',
      apiPort: 3000,
      rendererSessionToken: 'a'.repeat(64),
      databaseReady: true as const,
    })),
    shutdown: async () => undefined,
  },
});
await host.completed;

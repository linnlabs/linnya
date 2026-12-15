import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  APP_SERVER_CONTROL_MAX_FRAME_BYTES,
  APP_SERVER_CONTROL_SCHEMA_VERSION,
  encodeAppServerControlFrame,
  parseAppServerChildControlFrame,
  type AppServerChildControlFrame,
} from '../../../app-hosts/linnya/app-server-control';
import { createBoundedJsonLineDecoder } from '../../../app-hosts/linnya/app-server-transport';

const hostFixture = fileURLToPath(new URL('./fixtures/workerThreadControlHost.ts', import.meta.url));
const noisyWorker = fileURLToPath(new URL('./fixtures/noisyPluginThread.worker.cjs', import.meta.url));

describe('插件线程与 App Server 控制通道', () => {
  it('插件线程往 stdout 打印时，父进程只收到合法控制帧，打印内容进入诊断流', async () => {
    const child = spawn(process.execPath, ['--import', 'tsx', hostFixture, noisyWorker], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const frames: AppServerChildControlFrame[] = [];
    const protocolFailures: Error[] = [];
    const decoder = createBoundedJsonLineDecoder({
      protocolName: 'App Server control protocol',
      maxFrameBytes: APP_SERVER_CONTROL_MAX_FRAME_BYTES,
      onValue: value => {
        const frame = parseAppServerChildControlFrame(value);
        frames.push(frame);
        // 与 Desktop 父进程一样：收到 ready 后请求关闭，子进程确认后退出。
        if (frame.kind === 'ready') {
          child.stdin.write(encodeAppServerControlFrame({
            schema_version: APP_SERVER_CONTROL_SCHEMA_VERSION,
            kind: 'request',
            request_id: 'shutdown-1',
            operation: 'shutdown',
          }));
        }
        if (frame.kind === 'response') child.stdin.end();
      },
      onFailure: error => {
        protocolFailures.push(error);
        child.kill();
      },
    });
    child.stdout.on('data', (chunk: Buffer) => decoder.push(chunk));
    let diagnostics = '';
    child.stderr.on('data', (chunk: Buffer) => {
      diagnostics += chunk.toString('utf8');
    });

    const exitCode = await new Promise<number | null>(resolve => child.once('exit', resolve));

    expect(protocolFailures).toEqual([]);
    expect(frames.map(frame => frame.kind)).toEqual(['ready', 'response']);
    expect(exitCode).toBe(0);
    expect(diagnostics).toContain('plugin-thread-console-log-noise');
    expect(diagnostics).toContain('plugin-thread-raw-stdout-noise');
    // 子进程要加载 tsx 和控制协议模块，并发负载下会超过默认 5 秒。
  }, 30_000);
});

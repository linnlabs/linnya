import { Console } from 'node:console';
import { createRequire, enableCompileCache } from 'node:module';
import path from 'node:path';
import { installAppServerChildSignalOwnership } from '../functions/installAppServerChildSignalOwnership';

interface AppServerBackendModule {
  readonly runLinnyaAppServerProcess: () => Promise<void>;
}

// Backend 大 bundle 可能在模块初始化阶段打印日志；必须先把全局 console 固定到 stderr，
// 再动态加载它，确保 stdout 从进程第一字节起只承载 control protocol。
Object.defineProperty(globalThis, 'console', {
  configurable: false,
  enumerable: true,
  writable: false,
  value: new Console({ stdout: process.stderr, stderr: process.stderr }),
});

// 启用 Node 24 原生 V8 编译缓存，加速后续启动加载 app-server-backend.cjs（默认落盘系统临时目录或 NODE_COMPILE_CACHE）。
try {
  enableCompileCache();
} catch (error: unknown) {
  console.warn('[App Server] enableCompileCache skipped:', error instanceof Error ? error.message : String(error));
}

const signalOwnership = installAppServerChildSignalOwnership();
const requireModule = createRequire(__filename);
const backendModule = parseBackendModule(
  requireModule(path.join(__dirname, 'app-server-backend.cjs')),
);

void backendModule.runLinnyaAppServerProcess().then(() => {
  process.exitCode = 0;
}).catch((error: unknown) => {
  process.stderr.write(
    `[App Server] fatal: ${error instanceof Error ? error.stack ?? error.message : String(error)}\n`,
  );
  process.exitCode = 1;
}).finally(() => {
  signalOwnership.dispose();
});

function parseBackendModule(value: unknown): AppServerBackendModule {
  if (typeof value !== 'object' || value === null) {
    throw new Error('App Server Backend module 不是对象');
  }
  const run = Reflect.get(value, 'runLinnyaAppServerProcess');
  if (typeof run !== 'function') {
    throw new Error('App Server Backend module 缺少 runLinnyaAppServerProcess');
  }
  return Object.freeze({ runLinnyaAppServerProcess: () => Promise.resolve(run()) });
}

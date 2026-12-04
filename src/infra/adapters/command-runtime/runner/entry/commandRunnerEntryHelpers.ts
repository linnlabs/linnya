import { prewarmCommandRunnerSchemas } from '../functions/prewarmCommandRunnerSchemas';

export const COMMAND_RUNNER_COMPILE_CACHE_WARMUP_ARG = '--compile-cache-warmup';

/**
 * 防御性清除 runner 进程自身的 compile-cache 环境变量。
 * Node 在执行入口模块前已完成 C++ 层编译缓存初始化；清理后即使内部辅助库误读
 * `process.env`，也不会将 `NODE_COMPILE_CACHE*` 透传给任何用户命令或子进程。
 */
export function sanitizeCommandRunnerCompileCacheEnvironment(): void {
  for (const key of Object.keys(process.env)) {
    const upper = key.toUpperCase();
    if (upper === 'NODE_COMPILE_CACHE' || upper === 'NODE_COMPILE_CACHE_PORTABLE') {
      delete process.env[key];
    }
  }
}

/**
 * 构建期生成只读 `portable: true` 编译缓存时的短路径：
 * 完成模块加载与固定无用户样本 Zod 预热后立即以退出码 0 结束，不依赖 IPC 通道，
 * 也不启动任何用户进程或平台沙箱。
 */
export function runCompileCacheWarmupIfRequested(
  platform: 'darwin' | 'win32',
  argv: readonly string[] = process.argv,
): boolean {
  if (!argv.includes(COMMAND_RUNNER_COMPILE_CACHE_WARMUP_ARG)) {
    return false;
  }
  prewarmCommandRunnerSchemas(platform);
  process.exitCode = 0;
  return true;
}

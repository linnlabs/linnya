import fs from 'node:fs';
import { createRequire, enableCompileCache } from 'node:module';
import path from 'node:path';

import {
  resolveReadOnlyCommandRunnerCompileCacheDirectory,
} from './resolveReadOnlyCommandRunnerCompileCache';

function resolveCurrentPlatform(): 'darwin' | 'win32' {
  if (process.platform === 'darwin' || process.platform === 'win32') {
    return process.platform;
  }
  throw new Error(`Unsupported command runner platform: ${process.platform}`);
}

const platform = resolveCurrentPlatform();
const rawPlatformBundlePath = path.join(__dirname, `commandRunnerProcess.${platform}.cjs`);
let platformBundlePath = rawPlatformBundlePath;
try {
  platformBundlePath = fs.realpathSync(rawPlatformBundlePath);
} catch {
  // 保持原始路径，让下方 require 报出清晰缺失错误。
}

// 直接运行兼容入口 `commandRunnerProcess.cjs` 时，也仅尝试挂载随包只读 `portable: true`
// 编译缓存；绝不调用无参 `enableCompileCache()` 写入共享 `/tmp` 或 `$TMPDIR`。
if (!process.env.NODE_COMPILE_CACHE) {
  const readOnlyCacheDir = resolveReadOnlyCommandRunnerCompileCacheDirectory({
    runnerPath: platformBundlePath,
    platform,
  });
  if (readOnlyCacheDir) {
    try {
      // Node 24.18+ 运行时支持对象参数 `{ directory, portable: true }`，而当前锁定的
      // `@types/node` 仍只声明旧版 `string` 重载，故通过 Reflect.apply 传入完整选项对象。
      Reflect.apply(enableCompileCache, undefined, [{
        directory: readOnlyCacheDir,
        portable: true,
      }]);
    } catch {
      // 缓存缺失或 Node 版本不匹配时无感回退到正常编译。
    }
  }
}

const requireModule = createRequire(platformBundlePath);
requireModule(platformBundlePath);

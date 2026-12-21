import { fork, type ForkOptions } from 'node:child_process';
import { join } from 'node:path';
import type { ColdFontScan } from '../../../../features/font-resolution';

export function createNodeColdFontScan(input: {
  readonly executablePath: string;
  readonly bundleDirectory: string;
  readonly systemRoot: string | undefined;
}): ColdFontScan {
  const entry = join(input.bundleDirectory, 'app-server-font-scan.cjs');
  // 目录枚举留在父进程，解码不需要应用环境、登录环境或父进程的 Node 启动参数。
  const env = Object.freeze(input.systemRoot ? { SystemRoot: input.systemRoot } : {});
  return (files, signal) => new Promise<string>((resolve, reject) => {
    const options = {
      execPath: input.executablePath,
      execArgv: ['--max-semi-space-size=4'],
      cwd: input.bundleDirectory,
      env,
      serialization: 'advanced',
      stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
      windowsHide: true,
      signal,
    } satisfies ForkOptions & { readonly windowsHide: boolean };
    const child = fork(entry, [], options);
    let failure: Error | undefined;
    let result: unknown;
    child.once('message', (message: unknown) => { result = message; });
    child.on('error', error => { failure ??= error; });
    // 只在 spawn 成功后才写清单，失败或取消也等 close，确保 effect 退出时已回收进程。
    child.once('spawn', () => {
      child.send(files, error => {
        if (!error) return;
        failure ??= error;
        child.kill();
      });
    });
    child.once('close', (code, termination) => {
      if (failure) reject(failure);
      else if (code !== 0 || typeof result !== 'string') {
        reject(new Error(`字体扫描进程未完成 code=${code} signal=${termination}`));
      } else resolve(result);
    });
  });
}

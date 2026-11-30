import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';

const guard = resolve('scripts/guards/tsc-baseline-guard.mjs');
it('基线保留正常诊断；编译器崩溃、信号终止与无诊断失败均不得收紧基线', () => {
  const root = mkdtempSync(join(tmpdir(), 'typecheck-process-'));
  try {
    mkdirSync(join(root, 'node_modules/.bin'), { recursive: true });
    mkdirSync(join(root, '.baseline'));
    const baseline = 'Total errors: 1\n';
    for (const name of ['typescript-errors', 'renderer-typescript-errors']) writeFileSync(join(root, `.baseline/${name}.txt`), baseline);
    const compiler = (name: string, code: string) => {
      const path = join(root, 'node_modules/.bin', name);
      writeFileSync(path, `#!/usr/bin/env node\n${code}\n`); chmodSync(path, 0o755);
    };
    const diagnostics = "console.log('src/example.ts(1,1): error TS2322: mismatch'); process.exit(2)";
    // vue-tsc 链接到 tsc，两个假编译器共用一个文件：macOS 对每个新建的可执行文件第一次运行都要做一次系统安全检查，
    // 实测空闲时约 0.3 秒、本地 CI 负载下超过 1 秒，是这条用例的主要耗时，共用后只检查一次。
    // 下面每轮就地改写 tsc 不会再触发检查；vue-tsc 只在第一轮跑到，后面几轮 tsc 先失败，门禁在那里就退出。
    compiler('tsc', diagnostics); symlinkSync('tsc', join(root, 'node_modules/.bin/vue-tsc'));
    execFileSync(process.execPath, [guard], { cwd: root });
    for (const code of ["process.exit(7)", "process.exit(1)", "process.kill(process.pid, 'SIGTERM')"]) {
      compiler('tsc', code);
      const result = spawnSync(process.execPath, [guard, '--update-baseline'], { cwd: root, encoding: 'utf8' });
      expect(result.status).toBe(2);
      expect(result.stderr).toContain('未正常完成');
      expect(readFileSync(join(root, '.baseline/typescript-errors.txt'), 'utf8')).toBe(baseline);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

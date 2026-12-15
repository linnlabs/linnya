import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';

const guard = resolve('scripts/guards/tsc-baseline-guard.mjs');
it('插件测试基线独立收紧，新增错误或编译器异常都不能通过更新基线接纳', () => {
  const root = mkdtempSync(join(tmpdir(), 'typecheck-process-'));
  try {
    mkdirSync(join(root, 'node_modules/.bin'), { recursive: true });
    mkdirSync(join(root, '.baseline'));
    const baseline = 'Total errors: 1\n';
    for (const name of ['typescript-errors', 'renderer-typescript-errors', 'plugin-tests-typescript-errors']) writeFileSync(join(root, `.baseline/${name}.txt`), baseline);
    const compiler = (name: string, code: string) => {
      const path = join(root, 'node_modules/.bin', name);
      writeFileSync(path, `#!/usr/bin/env node\n${code}\n`); chmodSync(path, 0o755);
    };
    const diagnostics = "console.log('src/example.ts(1,1): error TS2322: mismatch'); process.exit(2)";
    // vue-tsc 链接到 tsc，两个假编译器共用一个文件：macOS 对每个新建的可执行文件第一次运行都要做一次系统安全检查，
    // 实测空闲时约 0.3 秒、本地 CI 负载下超过 1 秒，是这条用例的主要耗时，共用后只检查一次。
    // 下面每轮就地改写 tsc，三个项目共用这份编译器，按项目参数产生不同结果。
    compiler('tsc', diagnostics); symlinkSync('tsc', join(root, 'node_modules/.bin/vue-tsc'));
    execFileSync(process.execPath, [guard], { cwd: root });
    // 只消掉插件项目的旧错误，其他项目仍保留一条。更新后再模拟新增夹具类型错误。
    const pluginBaseline = join(root, '.baseline/plugin-tests-typescript-errors.txt');
    const pluginProject = "process.argv.includes('packages/plugins/tsconfig.json')";
    compiler('tsc', `if (${pluginProject}) process.exit(0);\n${diagnostics}`);
    execFileSync(process.execPath, [guard, '--update-baseline'], { cwd: root });
    expect(readFileSync(pluginBaseline, 'utf8').trim()).toBe('Total errors: 0');
    expect(readFileSync(join(root, '.baseline/renderer-typescript-errors.txt'), 'utf8')).toBe(baseline);
    compiler('tsc', `if (${pluginProject}) {
      console.log('packages/plugins/__tests__/fixtures/project.ts(1,1): error TS2322: mismatch');
      process.exit(2);
    }\n${diagnostics}`);
    const rejected = spawnSync(process.execPath, [guard, '--update-baseline'], { cwd: root, encoding: 'utf8' });
    expect(rejected.status).toBe(1);
    expect(rejected.stderr).toContain('插件集成测试 vue-tsc 错误数净增');
    expect(readFileSync(pluginBaseline, 'utf8').trim()).toBe('Total errors: 0');
    for (const code of ["process.exit(7)", "process.exit(1)", "process.kill(process.pid, 'SIGTERM')"]) {
      compiler('tsc', code);
      const result = spawnSync(process.execPath, [guard, '--update-baseline'], { cwd: root, encoding: 'utf8' });
      expect(result.status).toBe(2);
      expect(result.stderr).toContain('未正常完成');
      expect(readFileSync(join(root, '.baseline/typescript-errors.txt'), 'utf8')).toBe(baseline);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

import fs from 'node:fs';
import os from 'node:os';
import { createRequire } from 'node:module';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';

const execFileAsync = promisify(execFile);
const require = createRequire(import.meta.url);

describe('yogaRuntimeLoader', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    tempDirs.length = 0;
  });

  it('loads yoga-layout when Module._compile is patched without importModuleDynamically (NativeCompileCache)', async () => {
    // 宿主可能替换 Module._compile 来接入自己的编译缓存：
    // 这里替换它，用 vm.Script 编译但不传 importModuleDynamically
    const helperPath = path.resolve(__dirname, '..', 'yogaRuntimeLoader.cjs');

    const testScript = [
      "const Module = require('module');",
      "const vm = require('vm');",
      "const path = require('path');",
      '',
      '// 模拟 NativeCompileCache：覆盖 _compile，不传 importModuleDynamically',
      'const _original = Module.prototype._compile;',
      'Module.prototype._compile = function(content, filename) {',
      '  const wrapper = Module.wrap(content);',
      '  const script = new vm.Script(wrapper, {',
      '    filename,',
      '    lineOffset: 0,',
      '    displayErrors: true,',
      '    // 故意不传 importModuleDynamically，复现 NativeCompileCache 的行为',
      '  });',
      '  const compiledWrapper = script.runInThisContext({ filename });',
      '  const dirname = path.dirname(filename);',
      '  const args = [this.exports, require, this, filename, dirname, process, global, Buffer];',
      '  return compiledWrapper.apply(this.exports, args);',
      '};',
      '',
      `const { loadYoga } = require(${JSON.stringify(helperPath)});`,
      '(async () => {',
      '  const yoga = await loadYoga();',
      "  console.log('ncc-patched-loaded', typeof yoga.Node);",
      '})().catch((err) => {',
      '  console.error(err);',
      '  process.exit(1);',
      '});',
    ].join('\n');

    const runResult = await execFileAsync(process.execPath, ['-e', testScript], {
      cwd: process.cwd(),
    });

    expect(runResult.stdout).toContain('ncc-patched-loaded function');
    const stderrWithoutWarnings = runResult.stderr.replace(/\(node:\d+\) ExperimentalWarning:.*\n.*/g, '').trim();
    expect(stderrWithoutWarnings).toBe('');
  });

  it('loads yoga-layout from plugin-local node_modules when running outside the repo root', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yoga-artifact-local-'));
    tempDirs.push(tempDir);

    const artifactBackendDir = path.join(tempDir, 'dist/backend');
    const artifactNodeModulesDir = path.join(artifactBackendDir, 'node_modules');
    const helperPath = path.join(artifactBackendDir, 'yogaRuntimeLoader.cjs');
    const yogaPackageDir = path.resolve(path.dirname(require.resolve('yoga-layout/load')), '../..');

    fs.mkdirSync(artifactNodeModulesDir, { recursive: true });
    fs.copyFileSync(path.resolve(__dirname, '..', 'yogaRuntimeLoader.cjs'), helperPath);
    fs.cpSync(yogaPackageDir, path.join(artifactNodeModulesDir, 'yoga-layout'), {
      recursive: true,
    });

    const runResult = await execFileAsync(process.execPath, [
      '-e',
      [
        `const { loadYoga } = require(${JSON.stringify(helperPath)});`,
        '(async () => {',
        '  const yoga = await loadYoga();',
        "  console.log('artifact-local-loaded', typeof yoga.Node);",
        '})().catch((err) => {',
        '  console.error(err);',
        '  process.exit(1);',
        '});',
      ].join(''),
    ], {
      cwd: os.tmpdir(),
    });

    expect(runResult.stdout).toContain('artifact-local-loaded function');
    const stderrWithoutWarnings = runResult.stderr.replace(/\(node:\d+\) ExperimentalWarning:.*\n.*/g, '').trim();
    expect(stderrWithoutWarnings).toBe('');
  });
});

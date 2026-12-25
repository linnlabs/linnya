import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { build } from 'tsup';
import { afterEach, expect, it } from 'vitest';

import { defineCommonJsModuleUrl } from '../functions/defineCommonJsModuleUrl';
import { findRuntimePackageImports } from '../functions/findRuntimePackageImports.mjs';
import { backendCommonJsPlugin } from './backendCommonJsPlugin';

const directories: string[] = [];
afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function writePackage(root: string, name: string, source: string): void {
  const directory = path.join(root, 'node_modules', name);
  mkdirSync(directory, { recursive: true });
  writeFileSync(path.join(directory, 'package.json'), JSON.stringify({ name, version: '1.0.0', main: 'index.js' }));
  writeFileSync(path.join(directory, 'index.js'), source);
}

it('拆出的分块首次使用时才加载，第三方包里的内置模块照常取到，外部引用仍能被门禁识别', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'linnya-backend-commonjs-'));
  directories.push(root);
  writePackage(root, 'bundled', `
    const path = require('node:path');
    let native; try { native = require('optional-native'); } catch { native = 'fallback'; }
    // 与 raw-body、on-finished 相同的写法：取不到就当没有这个模块，上下文从此断开。
    function readHooks() { try { return require('async_hooks'); } catch { return {}; } }
    module.exports = { join: () => path.posix.join('a', 'b'), native, keepsContext: typeof readHooks().AsyncResource === 'function' };
  `);
  writeFileSync(path.join(root, 'entry.ts'), `
    import { fileURLToPath } from 'node:url';
    export const loadedFrom = fileURLToPath(import.meta.url);
    export async function firstUse() { const { default: bundled } = await import('bundled'); return [bundled.join(), bundled.native, bundled.keepsContext]; }
    export async function sharedUse() { return import('bundled').then(value => value.default.join()); }
  `);
  const outDir = path.join(root, 'dist');
  await build({
    config: false, silent: true, entry: { backend: path.join(root, 'entry.ts') }, outDir,
    esbuildOptions: defineCommonJsModuleUrl,
    format: ['esm'], splitting: true, platform: 'node', target: 'node24', noExternal: ['bundled'], external: ['optional-native'],
    outExtension: () => ({ js: '.cjs' }), plugins: [backendCommonJsPlugin()],
  });

  const script = `const b = require(${JSON.stringify(path.join(outDir, 'backend.cjs'))});
    const loaded = () => Object.keys(require.cache).length;
    (async () => { const before = loaded(); const [first, shared] = await Promise.all([b.firstUse(), b.sharedUse()]);
      console.log(JSON.stringify({ file: b.loadedFrom, first, shared, loadedOnUse: loaded() - before })); })();`;
  const result: unknown = JSON.parse(execFileSync(process.execPath, ['-e', script], { encoding: 'utf8' }));
  expect(result).toEqual({ file: realpathSync(path.join(outDir, 'backend.cjs')), first: ['a/b', 'fallback', true], shared: 'a/b', loadedOnUse: 1 });

  const imports = await Promise.all(readdirSync(outDir).map(file => findRuntimePackageImports(path.join(outDir, file))));
  expect(imports.flat()).toEqual(['optional-native']);
}, 30_000);

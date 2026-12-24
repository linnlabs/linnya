import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'vite';
import { afterEach, describe, expect, it } from 'vitest';

import { rendererSourcePlugin } from './rendererSourcePlugin';

const directories: string[] = [];
afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function evaluate(file: string): unknown {
  const script = `console.log(JSON.stringify((await import(${JSON.stringify(pathToFileURL(file).href)})).default))`;
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '--eval', script], { encoding: 'utf8' }));
}

/** 用真实 Vite 构建同一份源码，再分别执行源码和产物。 */
async function buildAndRun(source: string, kind: '主界面' | '插件') {
  const root = mkdtempSync(path.join(os.tmpdir(), 'linnya-renderer-source-'));
  directories.push(root);
  const entry = path.join(root, 'entry.mjs');
  writeFileSync(entry, source);
  await build({
    root,
    configFile: false,
    logLevel: 'silent',
    plugins: [rendererSourcePlugin()],
    build: {
      target: 'es2022',
      ...(kind === '插件'
        ? { lib: { entry, formats: ['es'], fileName: () => 'index.mjs' } }
        : { rollupOptions: { input: entry, preserveEntrySignatures: 'strict', output: { entryFileNames: 'index.mjs' } } }),
    },
  });
  const output = path.join(root, 'dist/index.mjs');
  return { code: readFileSync(output, 'utf8'), expected: evaluate(entry), actual: evaluate(output) };
}

describe('界面脚本重印', () => {
  it.each(['主界面', '插件'] as const)('%s产物转义非 ASCII 字符并保留许可证注释，执行结果与源码一致', async kind => {
    const { code, expected, actual } = await buildAndRun(String.raw`
      /*! © Example authors */
      const labels = { 名称: '画布', note: '进度：😀' };
      const total = [1, 2, 3].length;
      const year = /(?<年>\d{4})年/u.exec('今年是2026年');
      const nested = /[一-龥]+/.exec('a' + '中b'.replace(/文|中/, '好'));
      const steps = [0, 1].map(() => { const step = /项/g; step.test('一项两项'); return step.lastIndex; });
      export default [
        labels, ${'`共 ${total} 项，“已完成”`'}, year.groups.年, nested[0], steps,
        /^[À-ÿ]+$/u.test('Éñ'), /^\é\\ß$/.test('é\\ß'), /µ/i.test('µ'),
        /^[😀🎉]{2}$/u.test('😀🎉'), /^[😀]$/.test('😀'), /^\中\\文$/.test('中\\文'), 12 / Number(/中/.test('中')),
      ];
    `, kind);
    expect(actual).toEqual(expected);
    expect(code.replace('© Example authors', '')).not.toMatch(/[\u0080-\uFFFF]/);
    expect(code).toContain('© Example authors');
  });

  it('带标签模板的原文不变', async () => {
    const { expected, actual } = await buildAndRun(
      'export default [String.raw`\\n中文${1}`, /[中文]+/.exec("的中文")[0]];',
      '插件',
    );
    expect(actual).toEqual(expected);
  });
});

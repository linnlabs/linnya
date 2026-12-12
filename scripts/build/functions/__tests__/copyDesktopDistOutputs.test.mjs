import os from 'node:os';
import path from 'node:path';
import fs from 'fs-extra';
import { afterEach, describe, expect, it } from 'vitest';

import { copyDesktopDistOutputs } from '../copyDesktopDistOutputs.mjs';

const roots = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => fs.remove(root)));
});

async function workspace() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'desktop-dist-outputs-'));
  roots.push(root);
  return { distDir: path.join(root, 'dist'), destinationDir: path.join(root, 'dist_build', 'dist') };
}

/** 一次完整构建在 dist/ 里留下的 Desktop 产物。 */
async function writeBuildOutputs(distDir) {
  await fs.outputFile(path.join(distDir, 'main', 'main.jsc'), 'bytecode');
  await fs.outputFile(path.join(distDir, 'main', 'app-server-backend.cjs'), 'backend');
  await fs.outputFile(path.join(distDir, 'renderer', 'index.html'), '<html></html>');
  await fs.outputFile(path.join(distDir, 'audio-processing.worker.cjs'), 'audio');
  await fs.outputFile(path.join(distDir, 'semantic-schema.worker.cjs'), 'fields');
  await fs.outputFile(path.join(distDir, 'plugin-runtime.worker.cjs'), 'plugin runtime');
}

describe('打包只收 dist/ 里 Desktop 自己的构建产物', () => {
  it('本机验收和发布流程留在 dist/ 的东西不进安装包，开发签名私钥尤其不能带进去', async () => {
    const { distDir, destinationDir } = await workspace();
    await writeBuildOutputs(distDir);
    // 插件目录验收留下的开发 catalog 与签名私钥、发布用的运行时组件、插件化以前的旧 Worker。
    await fs.outputFile(path.join(distDir, 'dev-plugin-catalog', 'dev-signing-key.pem'), 'PRIVATE KEY');
    await fs.outputFile(path.join(distDir, 'runtime-components', 'qdrant', 'qdrant.zip'), 'zip');
    await fs.outputFile(path.join(distDir, 'ingestion.worker.cjs'), 'stale worker');
    const logs = [];

    const result = await copyDesktopDistOutputs({ distDir, destinationDir, log: line => logs.push(line) });

    expect((await fs.readdir(destinationDir)).sort()).toEqual(
      ['audio-processing.worker.cjs', 'main', 'plugin-runtime.worker.cjs', 'renderer', 'semantic-schema.worker.cjs'],
    );
    expect(await fs.readFile(path.join(destinationDir, 'main', 'main.jsc'), 'utf8')).toBe('bytecode');
    expect(result.skipped).toEqual(['dev-plugin-catalog', 'ingestion.worker.cjs', 'runtime-components']);
    // 跳过了什么要说出来，打包的人能看到 dist/ 里还躺着什么。
    expect(logs).toEqual([expect.stringContaining('dev-plugin-catalog, ingestion.worker.cjs, runtime-components')]);
  });

  it('构建没跑完、缺了产物时直接报错，不打出缺件的安装包', async () => {
    const { distDir, destinationDir } = await workspace();
    await writeBuildOutputs(distDir);
    await fs.remove(path.join(distDir, 'plugin-runtime.worker.cjs'));

    await expect(copyDesktopDistOutputs({ distDir, destinationDir, log: () => {} }))
      .rejects.toThrow('dist/ 缺少 Desktop 构建产物：plugin-runtime.worker.cjs');
  });
});

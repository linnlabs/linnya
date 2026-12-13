import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { on, once } from 'node:events';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import { expect, it } from 'vitest';
import { SignedPluginCatalogPayloadSchema } from '../../packages/schemas/src/plugins/catalog.ts';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const server = 'scripts/e2e/plugin-remote/serve-dev-plugin-catalog.mjs';
const plugin = 'catalog-fixture';
const version = '1.0.0';
const entryPath = 'dist/backend/index.cjs';

function copyFixtureFiles(root, files) {
  for (const file of files) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    copyFileSync(join(repoRoot, file), join(root, file));
  }
}

function prepareFixture(root, requiresRuntimes = []) {
  // 在独立目录运行真实服务和 catalog 生成器，只把插件的打包命令替换成小型 ZIP 夹具。
  copyFixtureFiles(root, [server, 'scripts/release/generate-plugin-catalog.mjs', 'scripts/release/plugin-release-targets.mjs']);
  symlinkSync(join(repoRoot, 'node_modules'), join(root, 'node_modules'), 'junction');
  symlinkSync(join(repoRoot, 'scripts/release/functions'), join(root, 'scripts/release/functions'), 'junction');
  const packageDir = join(root, 'packages/plugins', plugin);
  mkdirSync(packageDir, { recursive: true });
  symlinkSync(join(repoRoot, 'packages/schemas'), join(root, 'packages/schemas'), 'junction');
  writeFileSync(join(packageDir, 'plugin.json'), JSON.stringify({
    id: plugin, version, name: 'Catalog fixture', description: 'Local artifact fixture', developer: 'Test',
    details: ['Verifies that changed source is packaged.'], entry: { backend: entryPath }, requiresRuntimes,
  }));
  writeFileSync(join(packageDir, 'package.json'), JSON.stringify({
    name: plugin, version, scripts: { 'package:artifact': 'node package-fixture.cjs' },
    linnya: { release: { includeInOfficialRelease: true } },
  }));
  writeFileSync(join(packageDir, 'package-fixture.cjs'), `
const { mkdir, readFile, writeFile } = require('node:fs/promises');
const JSZip = require('jszip');
(async () => {
  const manifest = await readFile('plugin.json');
  const { id, version, entry } = JSON.parse(manifest);
  const zip = new JSZip();
  zip.file('plugin.json', manifest);
  zip.file(entry.backend, await readFile('source.cjs'));
  await mkdir('dist/artifacts', { recursive: true });
  await writeFile('dist/artifacts/' + id + '-' + version + '.zip', await zip.generateAsync({ type: 'nodebuffer' }));
})().catch(error => { console.error(error); process.exitCode = 1; });
`);
  return join(packageDir, 'source.cjs');
}

async function downloadArtifact(root, readArtifact = catalog => catalog.plugins[0]) {
  const child = spawn(process.execPath, ['--import', 'tsx', server, '--plugin', plugin], {
    cwd: root, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const closed = once(child, 'close');
  const output = createInterface({ input: child.stdout });
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  const signal = AbortSignal.timeout(10_000);
  const urlPrefix = '  LINNYA_DEV_PLUGIN_CATALOG_URL=';
  try {
    for await (const [line] of on(output, 'line', { signal, close: ['close'] })) {
      if (!line.startsWith(urlPrefix)) continue;
      const response = await fetch(line.slice(urlPrefix.length), { signal });
      expect(response.status).toBe(200);
      const { payload } = await response.json();
      const catalog = SignedPluginCatalogPayloadSchema.parse(JSON.parse(Buffer.from(payload, 'base64').toString('utf8')));
      const [entry] = catalog.plugins;
      expect(entry).toMatchObject({ id: plugin, version });
      expect(basename(new URL(entry.artifactUrl).pathname)).toBe(`${plugin}-${version}.zip`);
      const artifact = readArtifact(catalog);
      const download = await fetch(artifact.artifactUrl, { signal });
      expect(download.status).toBe(200);
      const bytes = Buffer.from(await download.arrayBuffer());
      expect(bytes.byteLength).toBe(artifact.size);
      expect(createHash('sha512').update(bytes).digest('hex')).toBe(artifact.sha512);
      return { artifact, zip: await JSZip.loadAsync(bytes) };
    }
    throw new Error(`开发 catalog 发布 URL 前退出：${stderr}`);
  } finally {
    output.close();
    child.kill();
    await closed;
  }
}

it('重启开发 catalog 时重新打包同版本的变更内容', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dev-plugin-catalog-'));
  try {
    const source = prepareFixture(root);
    const firstSource = 'module.exports = "first build";\n';
    const secondSource = 'module.exports = "second build";\n';
    writeFileSync(source, firstSource);
    const first = await downloadArtifact(root);
    expect(await first.zip.file(entryPath)?.async('string')).toBe(firstSource);

    writeFileSync(source, secondSource);
    const second = await downloadArtifact(root);
    expect(await second.zip.file(entryPath)?.async('string')).toBe(secondSource);
    expect(second.artifact.sha512).not.toBe(first.artifact.sha512);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 25_000);

const runtimeCatalog = JSON.parse(readFileSync(join(repoRoot, 'config/qdrant-runtime.json'), 'utf8'));
const target = runtimeCatalog.targets.find(item => item.platform === process.platform && item.architecture === process.arch);

it.runIf(Boolean(target))('开发 catalog 只丢失运行时 ZIP 时按原回执重建并提供下载', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dev-plugin-runtime-'));
  try {
    const source = prepareFixture(root, [{ id: 'qdrant', range: runtimeCatalog.version }]);
    writeFileSync(source, 'module.exports = {};');
    // 用小文件代替原生程序，保留真实的锁定摘要校验、离线打包、签名与下载链路。
    const executable = Buffer.from('fixture runtime');
    const binaryDir = join(root, 'extraResources/bin/qdrant', target.output_directory);
    mkdirSync(binaryDir, { recursive: true });
    writeFileSync(join(binaryDir, target.executable_file_name), executable);
    if (process.platform === 'win32') {
      const vcDir = join(root, 'build/windows-app-local-runtime', process.arch);
      mkdirSync(vcDir, { recursive: true });
      for (const dll of ['msvcp140.dll', 'vcruntime140.dll', 'vcruntime140_1.dll']) writeFileSync(join(vcDir, dll), dll);
    }
    mkdirSync(join(root, 'config'));
    writeFileSync(join(root, 'config/qdrant-runtime.json'), JSON.stringify({
      ...runtimeCatalog,
      targets: [{
        ...target, executable_size_bytes: executable.length,
        executable_sha256: createHash('sha256').update(executable).digest('hex'),
      }],
    }));
    copyFixtureFiles(root, [
      'scripts/build/qdrant-runtime/definitions/qdrant-runtime-catalog.cjs',
      'scripts/build/qdrant-runtime/functions/qdrant-runtime-integrity.cjs',
      'scripts/release/package-runtime-component.mjs',
      `scripts/release/evidence/reviewed-upstream-licenses/qdrant-${runtimeCatalog.version}-LICENSE`,
    ]);
    const runtime = catalog => catalog.runtimes[0].targets[0];
    const first = await downloadArtifact(root, runtime);
    const directory = join(root, 'dist/runtime-components/qdrant', runtimeCatalog.version, `${process.platform}-${process.arch}`);
    const metadata = JSON.parse(readFileSync(join(directory, 'runtime.json'), 'utf8'));
    rmSync(join(directory, metadata.artifactFile));
    const second = await downloadArtifact(root, runtime);
    expect(second.artifact.sha512).toBe(first.artifact.sha512);
    expect(await second.zip.file(metadata.executable)?.async('nodebuffer')).toEqual(executable);

    // 缓存完整时无需重新读取原生程序。
    rmSync(join(binaryDir, target.executable_file_name));
    const cached = await downloadArtifact(root, runtime);
    expect(cached.artifact.sha512).toBe(first.artifact.sha512);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 25_000);

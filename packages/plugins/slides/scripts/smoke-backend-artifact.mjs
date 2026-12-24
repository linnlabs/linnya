import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { tsImport } from 'tsx/esm/api';
import prepareExtraResources from '../../../../scripts/build/prepare-extra-resources.cjs';

const repositoryRoot = fileURLToPath(new URL('../../../..', import.meta.url));
const { backendBuildOptions } = await tsImport('../../../../tsup.backend.config.ts', import.meta.url);
const devRoot = path.join(repositoryRoot, '_dev_data');
await mkdir(devRoot, { recursive: true });
const probeDir = await mkdtemp(path.join(devRoot, 'slides-probe-'));
const bundledRoot = await mkdtemp(path.join(tmpdir(), 'linnya-slides-artifact-'));
try {
  // 只预编译宿主探针。直接用 tsx 会让仓库路径别名把制品内的 MathJax 换成源码。
  const probe = path.join(probeDir, 'probe.cjs');
  await Promise.all([
    prepareExtraResources.preparePluginBundles({
      pluginIds: ['slides'], pluginResourceRoot: bundledRoot, resetRoot: true, requireExactPluginIds: true,
    }),
    build({
      absWorkingDir: repositoryRoot,
      entryPoints: ['packages/plugins/slides/dev/tools/backendArtifactSmoke.ts'],
      outfile: probe, bundle: true, platform: 'node', format: 'cjs', tsconfig: 'tsconfig.json',
      external: backendBuildOptions.external,
    }),
    copyFile(
      path.join(repositoryRoot, 'src/features/text-measurement/infrastructure/system/harfbuzzRuntimeLoader.cjs'),
      path.join(probeDir, 'harfbuzzRuntimeLoader.cjs'),
    ),
  ]);
  // 每条路径都要能独立唤醒后端。进程间不能共用模块缓存，也不能同时竞争 CPU 影响计时。
  for (const trigger of ['document', 'tool', 'cli']) {
    execFileSync(process.execPath, ['--expose-gc', probe, path.join(bundledRoot, 'slides'), trigger], {
      cwd: repositoryRoot,
      env: { ...process.env, LINNYA_PLUGIN_BACKEND_LOADING: 'disk' },
      stdio: 'inherit',
    });
  }
} finally {
  await rm(probeDir, { recursive: true, force: true });
  await rm(bundledRoot, { recursive: true, force: true });
}

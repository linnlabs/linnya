import { defineConfig } from 'tsup';
import { mkdir, copyFile, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'esbuild';
import { backendSourcePlugin } from '../../../scripts/build/orchestration/backendSourcePlugin';
import { createTsupBundleTrace } from '../../../scripts/build/bundle-trace/adapters/tsupBundleTracePlugin.mjs';
import { copySlidesTypeScriptRuntime } from './scripts/build/copyTypeScriptRuntime.mjs';
import { copySlidesYogaRuntime } from './scripts/build/copyYogaRuntime.mjs';
import {
  buildSlidesMathFormulaRuntime,
  SLIDES_MATHJAX_RUNTIME_PACKAGE,
} from './scripts/build/buildMathFormulaRuntime.mjs';
import { verifySlidesBackendBundle } from './scripts/verify-backend-bundle.mjs';

const hostBackendExternal = /^@plugin\/backend\//;
const packageDir = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = resolve(packageDir, '../../..');
const bundleTrace = createTsupBundleTrace({
  buildTarget: 'plugin-slides/backend',
  repositoryRoot,
});
const backendDir = 'dist/backend';
const backendMetafilePath = join(backendDir, 'metafile-cjs.json');
const packageRequire = createRequire(import.meta.url);
const pptxGenCommonJsEntry = packageRequire.resolve('pptxgenjs');

/**
 * backend 制品必须选择 PptxGenJS 的 Node/CommonJS 入口。
 * 默认 import condition 会选浏览器兼容 ESM 入口，重新带回 Electron VM 不支持的动态 import。
 */
function nodePptxGenEntryPlugin(): Plugin {
  return {
    name: 'slides-node-pptxgen-entry',
    setup(build) {
      build.onResolve({ filter: /^pptxgenjs$/ }, () => ({ path: pptxGenCommonJsEntry }));
    },
  };
}

/** 发布说明只供宿主展示，随版本累积。避免把整段历史重复内联到两个后端入口。 */
function backendManifestPlugin(): Plugin {
  return {
    name: 'slides-backend-manifest',
    setup(build) {
      build.onLoad({ filter: /[/\\]plugin\.json$/ }, async ({ path }) => {
        if (path !== join(packageDir, 'plugin.json')) return;
        const manifest: { releaseNotes?: unknown } = JSON.parse(await readFile(path, 'utf8'));
        delete manifest.releaseNotes;
        return { contents: JSON.stringify(manifest), loader: 'json' };
      });
    },
  };
}

/** 私有 MathJax runtime 是 artifact 内的单一物理副本，不能被 tsconfig alias 再内联。 */
function externalMathFormulaRuntimePlugin(): Plugin {
  return {
    name: 'slides-external-math-formula-runtime',
    setup(build) {
      build.onResolve(
        { filter: /^@linnya\/slides-mathjax-runtime$/ },
        args => ({ path: args.path, external: true }),
      );
    },
  };
}

async function copyResource(source: string, target: string): Promise<void> {
  await mkdir(dirname(target), { recursive: true });
  await copyFile(source, target);
}

async function copyBackendResources(): Promise<void> {
  await copyResource(
    'src/backend/sandbox/pptComposeProfile.ambient.d.ts',
    'dist/backend/sandbox/pptComposeProfile.ambient.d.ts'
  );
  await copySlidesTypeScriptRuntime({
    targetDir: join(backendDir, 'node_modules/typescript'),
  });
  await copyResource(
    'src/backend/codegen/compose/flex-layout/yogaRuntimeLoader.cjs',
    'dist/backend/yogaRuntimeLoader.cjs'
  );
  await copyResource(
    'src/backend/codegen/compose/flex-layout/yogaRuntimeLoader.cjs',
    'dist/backend/codegen/compose/flex-layout/yogaRuntimeLoader.cjs'
  );
  await copySlidesYogaRuntime({
    targetDir: join(backendDir, 'node_modules/yoga-layout'),
  });
}

async function finalizeBackendBuild(): Promise<void> {
  await buildSlidesMathFormulaRuntime();
  await copyBackendResources();
  try {
    await verifySlidesBackendBundle({
      backendDir,
      bundlePath: join(backendDir, 'index.cjs'),
      metafilePath: backendMetafilePath,
    });
  } finally {
    // metafile 只服务构建图门禁，不进入插件发布制品。
    await rm(backendMetafilePath, { force: true });
  }
}

export default defineConfig({
  entry: {
    index: 'src/backend/index.ts',
    // 共用一次清理、资源复制和构建追踪。关闭分块后，清单可独立装载。
    declaration: 'src/backend/declaration.ts',
    'raster-worker-preload': 'src/backend/features/slideRasterWorker/infrastructure/preload.ts',
    'brush-worker-preload':
      'src/backend/features/presentationBrushArtworkGeneration/infrastructure/preload.ts',
    'presentation-build-worker':
      'src/backend/features/presentationBuildExecution/infrastructure/workerEntry.ts',
  },
  format: ['cjs'],
  platform: 'node',
  target: 'node20',
  outDir: 'dist/backend',
  clean: true,
  splitting: false,
  treeshake: true,
  // 保留标识符和行结构供运行时诊断，只约简可证明等价的表达式。
  minifySyntax: true,
  metafile: true,
  esbuildPlugins: [
    backendManifestPlugin(),
    externalMathFormulaRuntimePlugin(),
    nodePptxGenEntryPlugin(),
    ...bundleTrace.esbuildPlugins,
  ],
  // 常驻入口沿用默认 ASCII 输出并处理正则和注释，避免 V8 为整份脚本保留双字节源码。
  plugins: [
    backendSourcePlugin({ entry: 'index.cjs', encodeLeadingComments: true }),
    {
      // 监听构建不走上面的转义，也不去掉说明文字；保留 UTF-8，入口体积才能和发布产物用同一个上限。
      name: 'slides-watch-charset',
      esbuildOptions(options) {
        if (this.options.watch) options.charset = 'utf8';
      },
    },
    ...bundleTrace.plugins,
  ],
  tsconfig: 'tsconfig.json',
  external: [
    'electron',
    'better-sqlite3',
    '@app/schemas',
    SLIDES_MATHJAX_RUNTIME_PACKAGE,
    hostBackendExternal,
  ],
  noExternal: [
    // 截图使用的附件体积上限没有 Host 子入口，仍随 Backend 内联。
    '@app/schemas/conversation/attachment-ref',
    // 数字格式是插件自带的纯计算；宿主没有提供这个 schemas 子入口，Backend 与 Worker 都必须内联。
    '@app/schemas/chart-number-format',
    '@xmldom/xmldom',
    '@linnya/foundation',
    '@linnya/color-core',
    '@linnya/text-diff-core',
    '@linnya/text-measurement-core',
    'acorn',
    'diff-match-patch',
    'jszip',
    'pptx-automizer',
    'pptxgenjs',
    'uuid',
    'zod',
  ],
  outExtension() {
    return {
      js: '.cjs',
    };
  },
  onSuccess: finalizeBackendBuild,
});

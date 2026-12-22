import { defineConfig } from 'tsup';

import { createTsupBundleTrace } from './scripts/build/bundle-trace/adapters/tsupBundleTracePlugin.mjs';
import { DESKTOP_TASK_WORKER_NAMES, desktopTaskWorkerEntry } from './scripts/build/definitions/desktopDistOutputs.mjs';
import { zodLocalePlugin } from './scripts/build/orchestration/zodLocalePlugin';

const bundleTrace = createTsupBundleTrace({
  buildTarget: 'desktop/task-workers',
  repositoryRoot: import.meta.dirname,
});

export default defineConfig({
  // 业务 Worker 随插件 artifact；Host 构建音频、字段管理与受限插件 bootstrap。打包按同一份清单收产物。
  entry: DESKTOP_TASK_WORKER_NAMES.map(desktopTaskWorkerEntry),
  format: ['cjs'],
  platform: 'node',
  target: 'node24',
  outDir: 'dist',
  splitting: false,
  // PDF.js 与 @napi-rs/canvas 都从生产依赖树运行时解析；后者包含平台原生二进制，
  // 不能打进 CJS worker bundle。
  external: ['electron', 'pdfjs-dist', '@napi-rs/canvas'],
  // Worker 是独立 CJS 入口，无法从公开安装包中的 workspace 软链取包。
  // 这些本地 package 属于编译期模块边界，生产字节必须被各 worker 自己携带；
  // 普通 npm 运行时依赖仍保持 external，由 Desktop 的生产依赖树统一安装。
  noExternal: [
    // 字段线程在独立 Node 中运行，安装版只给它外置的原生 SQLite。
    'zod', 'uuid', 'croner', 'fractional-indexing', 'diff-match-patch',
    /^@app\/schemas(?:\/|$)/u,
    /^@linnya\/foundation(?:\/|$)/u,
    '@linnlabs/linnkit-provider-ai-sdk',
    /^@linnlabs\/linnkit(?:\/|$)/u,
    /^@linnya\/provider-catalog(?:\/|$)/u,
  ],
  esbuildPlugins: [zodLocalePlugin(), ...bundleTrace.esbuildPlugins],
  plugins: bundleTrace.plugins,
  esbuildOptions(options) {
    options.minifyWhitespace = true;
    options.minifySyntax = true;
  },
});

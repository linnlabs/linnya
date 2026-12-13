import { desktopStartupBundles } from '../../../../build/definitions/desktopDistOutputs.mjs';

// start:electron 复用单独构建的插件和 Schema；探针按插件各自的开发声明检查。
export const resources = [
  ...desktopStartupBundles.map(bundle => bundle.output),
  'packages/plugins/slides/dist/raster-worker/worker.html',
  'packages/plugins/slides/dist/backend/raster-worker-preload.cjs',
  'packages/plugins/slides/dist/brush-worker/worker.html',
  'packages/plugins/slides/dist/backend/brush-worker-preload.cjs',
  'packages/plugins/slides/dist/backend/presentation-build-worker.cjs',
  'node_modules/@app/schemas/dist/index.js',
];

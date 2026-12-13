import { defineConfig } from 'tsup';

import { desktopSandboxRunner } from './scripts/build/definitions/desktopDistOutputs.mjs';
import { createTsupBundleTrace } from './scripts/build/bundle-trace/adapters/tsupBundleTracePlugin.mjs';

const bundleTrace = createTsupBundleTrace({
  buildTarget: 'desktop/sandbox-runner',
  repositoryRoot: import.meta.dirname,
});

export default defineConfig({
  ...desktopSandboxRunner,
  format: ['cjs'],
  platform: 'node',
  target: 'node20',
  clean: true,
  splitting: false,
  sourcemap: false,
  dts: false,
  noExternal: ['zod'],
  esbuildPlugins: bundleTrace.esbuildPlugins,
  plugins: bundleTrace.plugins,
  esbuildOptions(options) {
    options.minifyWhitespace = true;
    options.minifySyntax = true;
  },
});

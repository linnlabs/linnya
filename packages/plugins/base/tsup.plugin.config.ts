import path from 'node:path';
import { defineConfig, type Options } from 'tsup';
import { createTsupBundleTrace } from '../../../scripts/build/bundle-trace/adapters/tsupBundleTracePlugin.mjs';

const repositoryRoot = path.resolve(import.meta.dirname, '../../..');
const options: Options = {
  format: ['cjs'],
  platform: 'node',
  target: 'node24',
  clean: true,
  splitting: false,
  external: [/^@app\/schemas(?:\/|$)/, /^@plugin\/backend\//, 'electron'],
  noExternal: ['zod'],
  outExtension: () => ({ js: '.cjs' }),
};

export default defineConfig([
  {
    ...options,
    entry: { index: 'src/backend/index.ts' },
    outDir: 'dist/backend',
    ...createTsupBundleTrace({ buildTarget: 'plugin-base/backend', repositoryRoot }),
  },
  {
    ...options,
    entry: { 'base-cli': 'src/cli/standalone.ts' },
    outDir: 'dist/cli',
    ...createTsupBundleTrace({ buildTarget: 'plugin-base/cli', repositoryRoot }),
  },
]);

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
  external: [
    '@app/schemas',
    '@app/schemas/plugins/manifest',
    '@app/schemas/file-locator',
    /^@plugin\/backend\//,
    'electron',
  ],
  // 周期与字段选项的 schema 子路径随列规则打包，字段操作本身走宿主门面。
  noExternal: [
    'zod',
    '@app/schemas/scheduled-tasks',
    '@app/schemas/semantic-field-values',
    '@linnya/foundation',
  ],
  outExtension: () => ({ js: '.cjs' }),
};

export default defineConfig([
  {
    ...options,
    entry: { index: 'src/backend/index.ts', 'field-work': 'src/backend/features/columnManagement/fieldWork.ts' },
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

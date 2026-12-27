import path from 'node:path';
import { defineConfig, type Options } from 'tsup';
import { createTsupBundleTrace } from '../../../scripts/build/bundle-trace/adapters/tsupBundleTracePlugin.mjs';
import { backendSourcePlugin } from '../../../scripts/build/orchestration/backendSourcePlugin';
import { zodLocalePlugin } from '../../../scripts/build/orchestration/zodLocalePlugin';

const repositoryRoot = path.resolve(import.meta.dirname, '../../..');
const backendTrace = createTsupBundleTrace({ buildTarget: 'plugin-base/backend', repositoryRoot });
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
  // 周期与字段选项的 schema 子路径随列规则打包，字段操作本身走宿主门面；命令行共用的小函数宿主不提供，也随包带上。
  noExternal: [
    'zod',
    '@app/schemas/linnya-commands',
    '@app/schemas/scheduled-tasks',
    '@app/schemas/semantic-field-values',
    '@linnya/foundation',
  ],
  outExtension: () => ({ js: '.cjs' }),
};

const cliTrace = createTsupBundleTrace({ buildTarget: 'plugin-base/cli', repositoryRoot });

export default defineConfig([
  {
    ...options,
    entry: { index: 'src/backend/index.ts', 'field-work': 'src/backend/features/columnManagement/fieldWork.ts' },
    outDir: 'dist/backend',
    esbuildPlugins: [zodLocalePlugin(), ...backendTrace.esbuildPlugins],
    plugins: [
      backendSourcePlugin({ entry: 'index.cjs', encodeLeadingComments: true }),
      ...backendTrace.plugins,
    ],
  },
  {
    ...options,
    entry: { 'base-cli': 'src/cli/standalone.ts' },
    outDir: 'dist/cli',
    esbuildPlugins: [zodLocalePlugin(), ...cliTrace.esbuildPlugins],
    plugins: cliTrace.plugins,
  },
]);

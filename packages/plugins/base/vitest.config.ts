import { resolve } from 'node:path';
import { createPluginVitestConfig } from '../../../scripts/test-runner/vitest.plugin.config';

export default createPluginVitestConfig({
  packageDirectory: import.meta.dirname,
  packageAliases: [
    {
      find: /^@plugin\/base\/shared$/,
      replacement: resolve(import.meta.dirname, 'src/shared/index.ts'),
    },
  ],
});

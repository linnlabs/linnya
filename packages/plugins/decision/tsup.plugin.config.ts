import { defineConfig } from 'tsup';
import { zodLocalePlugin } from '../../../scripts/build/orchestration/zodLocalePlugin';

export default defineConfig({
  entry: { index: 'src/backend/index.ts' },
  format: ['cjs'],
  platform: 'node',
  target: 'node24',
  outDir: 'dist/backend',
  clean: true,
  splitting: false,
  tsconfig: 'tsconfig.json',
  external: ['@app/schemas', /^@plugin\/backend\//],
  noExternal: ['zod'],
  esbuildPlugins: [zodLocalePlugin()],
  outExtension: () => ({ js: '.cjs' }),
});

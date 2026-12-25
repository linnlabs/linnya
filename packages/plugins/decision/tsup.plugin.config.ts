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
  // 命令行共用的小函数宿主不提供，随包带上。
  noExternal: ['zod', '@app/schemas/linnya-commands'],
  esbuildPlugins: [zodLocalePlugin()],
  outExtension: () => ({ js: '.cjs' }),
});

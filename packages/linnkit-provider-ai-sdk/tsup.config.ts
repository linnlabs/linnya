import { defineConfig } from 'tsup';

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    conformance: 'conformance/index.ts',
  },
  format: ['cjs', 'esm'],
  platform: 'node',
  // AI SDK 7 与当前正式 Provider packages 的公开 engines 下限均为 Node 22。
  target: 'node22',
  outDir: 'dist',
  dts: true,
  sourcemap: true,
  clean: true,
  splitting: false,
  treeshake: true,
  noExternal: ['@linnya/foundation'],
  external: [
    '@linnlabs/linnkit-provider-ai-sdk',
    '@linnlabs/linnkit',
    '@linnlabs/linnkit/ports',
    '@linnlabs/linnkit/contracts',
  ],
});

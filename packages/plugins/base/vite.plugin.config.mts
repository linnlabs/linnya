import vue from '@vitejs/plugin-vue';
import path from 'node:path';
import { defineConfig } from 'vite';
import { createViteBundleTracePlugin } from '../../../scripts/build/bundle-trace/adapters/viteBundleTracePlugin.mjs';
import { rendererSourcePlugin } from '../../../scripts/build/orchestration/rendererSourcePlugin';
import { rendererStylesheetManifestPlugin } from '../build/rendererStylesheetManifestPlugin';
import {
  isHostRendererExternal,
  resolveHostRendererExternalUrl,
} from '../rendererHostExternalMap.mjs';

const repositoryRoot = path.resolve(import.meta.dirname, '../../..');
const entry = path.resolve(import.meta.dirname, 'src/renderer/index.ts');
export default defineConfig({
  root: import.meta.dirname,
  plugins: [
    vue(),
    rendererStylesheetManifestPlugin({ entryPath: entry }),
    rendererSourcePlugin(),
    createViteBundleTracePlugin({ buildTarget: 'plugin-base/renderer', repositoryRoot }),
  ],
  define: { 'process.env.NODE_ENV': JSON.stringify('production'), process: 'undefined' },
  resolve: {
    alias: [
      {
        find: /^@app\/schemas$/,
        replacement: path.resolve(repositoryRoot, 'packages/schemas/src/index.ts'),
      },
      {
        find: /^@app\/schemas\/(.+)$/,
        replacement: path.resolve(repositoryRoot, 'packages/schemas/src/$1'),
      },
    ],
  },
  build: {
    target: 'es2020',
    outDir: 'dist/renderer',
    emptyOutDir: true,
    lib: { entry, formats: ['es'], fileName: () => 'index.js' },
    rollupOptions: {
      external: isHostRendererExternal,
      output: {
        paths: resolveHostRendererExternalUrl,
        assetFileNames: 'assets/[name]-[hash][extname]',
      },
    },
  },
});

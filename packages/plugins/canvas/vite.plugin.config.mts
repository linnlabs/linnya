import vue from '@vitejs/plugin-vue';
import crypto from 'node:crypto';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { isHostRendererExternal, resolveHostRendererExternalUrl } from '../rendererHostExternalMap.mjs';
import { rendererStylesheetManifestPlugin } from '../build/rendererStylesheetManifestPlugin';
import { createViteBundleTracePlugin } from '../../../scripts/build/bundle-trace/adapters/viteBundleTracePlugin.mjs';
import { rendererSourcePlugin } from '../../../scripts/build/orchestration/rendererSourcePlugin';
const packageDir = import.meta.dirname;
const repository = path.resolve(packageDir, '../../..');
const rendererEntry = path.resolve(packageDir, 'src/renderer/index.ts');

/**
 * Vite library 模式默认把 CSS 里的全部字体以 base64 内联（KaTeX 的 20×3 种格式使 style.css 膨胀至 1.48 MB）。
 * Electron/Chromium 只需要 woff2：这里剔除冗余 woff/ttf 回退，并将 woff2 拆成独立资产文件按需加载，
 * 既把启动期注入的 CSS 压到 ~42 KB，又保持独立插件制品的完整资源闭包。
 */
function externalizeRendererWoff2FontsPlugin(): Plugin {
  return {
    name: 'canvas-externalize-renderer-woff2-fonts',
    generateBundle(_outputOptions, bundle) {
      const emitted = new Set<string>();
      for (const item of Object.values(bundle)) {
        if (item.type !== 'asset' || !item.fileName.endsWith('.css') || typeof item.source !== 'string') continue;
        const stripped = item.source.replace(
          /,url\(data:(?:font\/|application\/x-font-)(?:woff|ttf);base64,[^)]+\)\s*format\(["']?(?:woff|truetype)["']?\)/gu,
          '',
        );
        item.source = stripped.replace(
          /url\(data:font\/woff2;base64,([A-Za-z0-9+/=]+)\)/gu,
          (_match, base64: string) => {
            const bytes = Buffer.from(base64, 'base64');
            const hash = crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 10);
            const fileName = `assets/katex-${hash}.woff2`;
            if (!emitted.has(fileName)) {
              emitted.add(fileName);
              this.emitFile({ type: 'asset', fileName, source: bytes });
            }
            return `url(./katex-${hash}.woff2)`;
          },
        );
      }
    },
  };
}

export default defineConfig({
  root: packageDir,
  plugins: [vue(), externalizeRendererWoff2FontsPlugin(), rendererStylesheetManifestPlugin({ entryPath: rendererEntry }),
    rendererSourcePlugin(), createViteBundleTracePlugin({ buildTarget: 'plugin-canvas/renderer', repositoryRoot: repository })],
  // 插件 renderer 不能读 Node process；与 Slides 一致，依赖里的 process 探测在构建时折叠掉。
  define: { 'process.env.NODE_ENV': JSON.stringify('production'), process: 'undefined' },
  resolve: { alias: [
    { find: /^@plugin\/canvas\/shared$/, replacement: path.resolve(packageDir, 'src/shared/index.ts') },
    { find: /^@app\/schemas$/, replacement: path.resolve(repository, 'packages/schemas/src/index.ts') },
    { find: /^@app\/schemas\/(.+)$/, replacement: path.resolve(repository, 'packages/schemas/src/$1') },
  ], dedupe: ['vue', 'pinia'] },
  build: { target: 'es2020', outDir: path.resolve(packageDir, 'dist/renderer'), emptyOutDir: true,
    lib: { entry: rendererEntry, formats: ['es'], fileName: () => 'index.js' },
    rollupOptions: { external: isHostRendererExternal, output: { paths: resolveHostRendererExternalUrl, assetFileNames: 'assets/[name]-[hash][extname]', chunkFileNames: 'chunks/[name]-[hash].js' } },
  },
});

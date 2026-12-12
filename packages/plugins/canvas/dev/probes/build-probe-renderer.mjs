import { build } from 'vite';
import vue from '@vitejs/plugin-vue';
import path from 'node:path';

/** 探针复用正式Vite/SFC编译，不在测试里复制RendererUI图标路径或维护第二套Vue编译器。 */
export async function buildProbeRenderer({ entry, root, output }) {
  await build({
    configFile: false, root: path.dirname(entry), base: './', logLevel: 'warn', plugins: [vue()],
    define: { 'process.env.NODE_ENV': '"production"', process: 'undefined' },
    resolve: { alias: [
      { find: /^@plugin\/canvas\/shared$/, replacement: path.join(root, 'packages/plugins/canvas/src/shared/index.ts') },
      { find: /^@app\/schemas$/, replacement: path.join(root, 'packages/schemas/src/index.ts') },
      { find: /^@app\/schemas\/(.+)$/, replacement: path.join(root, 'packages/schemas/src/$1') },
      // 探针页面没有 Host；用 Host 运行时提供给插件的同一份本地化实现。
      { find: /^@app\/localization$/, replacement: path.join(root, 'apps/renderer/app/localization/index.ts') },
      // Host 本地化实现在运行时依赖合同包的渲染端子路径；仓库根没有安装这个包，按正式渲染端构建的同一映射指到源码。
      { find: /^@linnya\/plugin-host-contract\/renderer\/(.+)$/, replacement: path.join(root, 'packages/plugin-host-contract/renderer/$1') },
      { find: /^@\/(.+)$/, replacement: path.join(root, 'apps/renderer/$1') },
    ], dedupe: ['vue'] },
    build: {
      target: 'es2022', outDir: output, emptyOutDir: false,
      lib: { entry, name: 'CanvasNativeProbe', formats: ['iife'], fileName: () => 'renderer.js', cssFileName: 'renderer' },
      rollupOptions: { output: { inlineDynamicImports: true } },
    },
  });
}

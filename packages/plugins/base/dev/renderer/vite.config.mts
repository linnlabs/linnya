import path from 'node:path';
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';
import { RENDERER_MODULE_RESOLUTION_CATALOG } from '../../../../../scripts/build/renderer-module-resolution/definitions/rendererModuleResolutionCatalog';
import { projectRendererViteAliases } from '../../../../../scripts/build/renderer-module-resolution/functions/projectRendererViteAliases';

// 本地化及其依赖沿用宿主的解析顺序，尤其是 @app/schemas 要先于 @app 命中。
const localizationAliases = projectRendererViteAliases(
  RENDERER_MODULE_RESOLUTION_CATALOG.filter(({ specifier }) =>
    ['@', '@app', '@app/schemas', '@linnya/plugin-host-contract/renderer'].includes(specifier)
  ),
  path.resolve(import.meta.dirname, '../../../../..'),
  'vite'
);

export default defineConfig({
  root: path.resolve(import.meta.dirname, '../..'),
  resolve: {
    alias: [
      ...localizationAliases,
      // 独立页没有桌面进程，导航、IPC 和推送仍由开发夹具提供。
      { find: '@plugin/renderer/workspaceRuntime', replacement: path.resolve(import.meta.dirname, 'workspaceRuntime.mjs') },
      { find: '@plugin/renderer/windowPaste', replacement: path.resolve(import.meta.dirname, 'windowPaste.ts') },
      { find: '@plugin/renderer/workspaceNavigation', replacement: path.resolve(import.meta.dirname, 'workspaceNavigation.ts') },
      { find: '@plugin/renderer/pluginIpcClient', replacement: path.resolve(import.meta.dirname, 'pluginIpcClient.ts') },
      { find: '@plugin/renderer/pluginPushClient', replacement: path.resolve(import.meta.dirname, 'pluginPushClient.ts') },
    ],
  },
  server: { open: '/dev/renderer/' },
  plugins: [vue()],
});

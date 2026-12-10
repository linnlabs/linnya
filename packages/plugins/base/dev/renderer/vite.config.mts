import path from 'node:path';
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';

export default defineConfig({
  root: path.resolve(import.meta.dirname, '../..'),
  resolve: {
    alias: {
      // 正式页面由宿主注入，开发页用只读中文文案的替身。
      '@app/localization': path.resolve(import.meta.dirname, 'localization.ts'),
      '@plugin/renderer/workspaceNavigation': path.resolve(
        import.meta.dirname,
        'workspaceNavigation.ts'
      ),
      '@plugin/renderer/pluginIpcClient': path.resolve(import.meta.dirname, 'pluginIpcClient.ts'),
      '@plugin/renderer/pluginPushClient': path.resolve(import.meta.dirname, 'pluginPushClient.ts'),
    },
  },
  server: { open: '/dev/renderer/' },
  plugins: [vue()],
});

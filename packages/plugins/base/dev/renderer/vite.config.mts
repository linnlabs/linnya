import path from 'node:path';
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';

export default defineConfig({
  root: path.resolve(import.meta.dirname, '../..'),
  server: { open: '/dev/renderer/' },
  plugins: [vue()],
});

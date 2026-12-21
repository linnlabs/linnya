import { basename } from 'node:path';
import { defineConfig } from 'tsup';

import { desktopAppServer } from './scripts/build/definitions/desktopDistOutputs.mjs';
import { createTsupBundleTrace } from './scripts/build/bundle-trace/adapters/tsupBundleTracePlugin.mjs';

const bundleTrace = createTsupBundleTrace({
  buildTarget: 'desktop/app-server',
  repositoryRoot: import.meta.dirname,
});

export default defineConfig({
  outDir: desktopAppServer.outDir,
  entry: {
    ...desktopAppServer.entry,
    'linnya-cli-runtime': 'src/app-hosts/linnya/cli-runtime/entry/cliRuntimeHostEntry.ts',
  },
  format: ['cjs'],
  platform: 'node',
  // Backend 产物由 Electron 主进程通过 CJS require 加载。linkedom 的 DOM 链和
  // AI SDK 7/Provider packages 都含纯 ESM 入口，必须在这里完成 CJS bundle 转换，
  // 不能把格式桥接责任推给 v8-compile-cache 或运行时动态加载。
  // App Server 由独立 Node 从 app.asar.unpacked 执行，不能像 Electron 一样解析 asar
  // 内的普通 node_modules。除原生/运行时加载模块外全部内联，生产依赖树统一解包供 Node 使用。
  noExternal: [
    /^(?!(?:electron|electron-store|better-sqlite3|yoga-layout|sharp|tiktoken|@node-rs\/jieba|@napi-rs\/canvas|pdfjs-dist|canvas)(?:$|\/)).*/,
  ],
  // sharp 是 N-API 原生模块（@img/* 预编译二进制），必须 external 从 node_modules 运行时解析，
  // 禁止打进 bundle（官方要求，与 better-sqlite3 同理；sharp 无需 electron-rebuild）。
  external: [
    'electron',
    'electron-store',
    'better-sqlite3',
    'yoga-layout',
    'sharp',
    // 分词器按自身 __dirname 加载 WASM；内联后只能偶然借到源码仓中的资源。
    'tiktoken',
    '@node-rs/jieba',
    '@node-rs/jieba/dict',
    '@napi-rs/canvas',
    'pdfjs-dist',
    'canvas',
  ],
  esbuildPlugins: bundleTrace.esbuildPlugins,
  plugins: [{
    name: 'backend-regexp-source',
    async renderChunk(code, chunk) {
      // 完整语法分析只用于单次构建，避免给每次增量重建增加一轮解析。调试映射保留原坐标。
      if (this.options.watch || this.options.sourcemap || basename(chunk.path) !== 'app-server-backend.cjs') return;
      const { encodeBackendRegExpLiterals } = await import('./scripts/build/functions/encodeBackendRegExpLiterals');
      return { code: encodeBackendRegExpLiterals(code) };
    },
  }, ...bundleTrace.plugins],
  esbuildOptions(options) {
    // 压缩空白与语法但保留标识符，兼顾包体/V8 冷解析提速与崩溃堆栈可读性、边界守卫稳定。
    options.minifyWhitespace = true;
    options.minifySyntax = true;
  },
});

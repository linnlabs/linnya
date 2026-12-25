import { defineCommonJsModuleUrl } from './scripts/build/functions/defineCommonJsModuleUrl';
import { defineConfig, type Options } from 'tsup';

import { desktopAppServer } from './scripts/build/definitions/desktopDistOutputs.mjs';
import { createTsupBundleTrace } from './scripts/build/bundle-trace/adapters/tsupBundleTracePlugin.mjs';
import { backendCommonJsPlugin } from './scripts/build/orchestration/backendCommonJsPlugin';
import { backendWatchMarkerPlugin, createBackendModuleInputs } from './scripts/build/orchestration/backendModuleInputs';
import { backendSourcePlugin } from './scripts/build/orchestration/backendSourcePlugin';
import { zodLocalePlugin } from './scripts/build/orchestration/zodLocalePlugin';

const backendTrace = createTsupBundleTrace({
  buildTarget: 'desktop/app-server',
  repositoryRoot: import.meta.dirname,
});
const hostTrace = createTsupBundleTrace({
  buildTarget: 'desktop/app-server-hosts',
  repositoryRoot: import.meta.dirname,
});

export const backendBuildOptions: Options = {
  outDir: desktopAppServer.outDir,
  format: ['cjs'],
  platform: 'node',
  // DOM 和模型 SDK 含纯 ESM 入口，必须在构建时内联并完成 CommonJS 转换。
  // App Server 由独立 Node 从 app.asar.unpacked 执行，不能像 Electron 一样解析 asar
  // 内的普通 node_modules。除原生/运行时加载模块外全部内联，生产依赖树统一解包供 Node 使用。
  noExternal: [
    /^(?!(?:electron|electron-store|better-sqlite3|yoga-layout|sharp|@node-rs\/jieba|@napi-rs\/canvas|pdfjs-dist|canvas)(?:$|\/)).*/,
  ],
  // sharp 是 N-API 原生模块（@img/* 预编译二进制），必须 external 从 node_modules 运行时解析，
  // 禁止打进 bundle（官方要求，与 better-sqlite3 同理；sharp 无需 electron-rebuild）。
  external: [
    'electron',
    'electron-store',
    'better-sqlite3',
    'yoga-layout',
    'sharp',
    '@node-rs/jieba',
    '@node-rs/jieba/dict',
    '@napi-rs/canvas',
    'pdfjs-dist',
    'canvas',
  ],
  esbuildOptions(options) {
    // 压缩空白与语法但保留标识符，兼顾包体/V8 冷解析提速与崩溃堆栈可读性、边界守卫稳定。
    options.minifyWhitespace = true;
    options.minifySyntax = true;
    defineCommonJsModuleUrl(options);
  },
};

const { 'app-server-backend': backend, ...desktopHosts } = desktopAppServer.entry;
const hosts = {
  ...desktopHosts,
  'linnya-cli-runtime': 'src/app-hosts/linnya/cli-runtime/entry/cliRuntimeHostEntry.ts',
};

export const backendBundleOptions = {
  ...backendBuildOptions,
  format: ['esm'],
  splitting: true,
  outExtension: () => ({ js: '.cjs' }),
  plugins: [backendCommonJsPlugin(), backendSourcePlugin({ encodeLeadingComments: false })],
} satisfies Options;

const moduleInputs = createBackendModuleInputs();

/**
 * 监听构建不拆分，所有入口合成一份配置。tsup 会为每份配置各监听一遍整个仓库，先构建完的一份
 * 挂上监听后，另一份写文件时可能已经没有可用的文件句柄（GitHub 的 macOS 机器上出现过）。
 */
const watchConfiguration: Options = {
  ...backendBuildOptions,
  entry: { ...hosts, 'app-server-backend': backend },
  esbuildPlugins: [zodLocalePlugin()],
  plugins: [backendWatchMarkerPlugin],
};

export default defineConfig(({ watch }) => watch ? watchConfiguration : [
  {
    ...backendBuildOptions,
    entry: hosts,
    esbuildPlugins: [zodLocalePlugin(), ...hostTrace.esbuildPlugins],
    plugins: hostTrace.plugins,
  },
  {
    ...backendBundleOptions,
    entry: { 'app-server-backend': backend },
    esbuildPlugins: [zodLocalePlugin(), moduleInputs.capture, ...backendTrace.esbuildPlugins],
    plugins: [...backendBundleOptions.plugins, moduleInputs.annotate, ...backendTrace.plugins],
  },
]);

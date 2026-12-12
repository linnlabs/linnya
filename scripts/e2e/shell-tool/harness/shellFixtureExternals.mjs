import { desktopEsbuildTargets } from '../../../build/definitions/desktopEsbuildTargets.mjs';

// 夹具在构建机打包，原生模块应由运行时按目标平台加载，不能把构建机的 .node 文件打进脚本。
export const desktopMainExternals = desktopEsbuildTargets.main.external.map(name => `--external:${name}`);

// Shell 场景还把命令和 Agent 链路装进同一入口，额外保留 PTY 原生库和分词器的 WASM 加载路径。
export const shellFixtureMainExternals = [
  ...desktopMainExternals,
  '--external:node-pty',
  '--external:tiktoken',
];

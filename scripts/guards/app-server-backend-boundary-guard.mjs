import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { findRuntimePackageImports } from '../build/functions/findRuntimePackageImports.mjs';

import { readBackendArtifacts } from './functions/readBackendArtifacts.mjs';

const root = process.cwd();
const entryPath = path.join(root, 'dist', 'main', 'app-server-entry.cjs');
const backendPath = path.join(root, 'dist', 'main', 'app-server-backend.cjs');
const cliRuntimePath = path.join(root, 'dist', 'main', 'linnya-cli-runtime.cjs');
const fontScanPath = path.join(root, 'dist', 'main', 'app-server-font-scan.cjs');
const entry = fs.readFileSync(entryPath, 'utf8');
const artifacts = readBackendArtifacts(root);
const cliRuntime = fs.readFileSync(cliRuntimePath, 'utf8');

if (Buffer.byteLength(entry, 'utf8') > 64 * 1024) {
  throw new Error('App Server tiny entry 超过 64 KiB，可能在 console 重定向前加载了 Backend');
}
const consoleBoundary = entry.search(/Object\.defineProperty\(\s*globalThis\s*,\s*["']console["']/u);
const backendLoad = entry.indexOf('app-server-backend.cjs');
if (consoleBoundary < 0 || backendLoad < 0 || consoleBoundary > backendLoad) {
  throw new Error('App Server tiny entry 必须先固定 stderr console，再加载 Backend bundle');
}
const scanPackages = await findRuntimePackageImports(fontScanPath);
if (scanPackages.length > 0) {
  throw new Error(`独立字体扫描必须只依赖随包 Node，发现外部包：${scanPackages.join(', ')}`);
}
if (artifacts.some(({ content }) => /require\(["']electron["']\)/u.test(content))) {
  throw new Error('App Server Backend bundle 不得加载 Electron runtime');
}
if (/ELECTRON_RUN_AS_NODE/u.test(entry)) {
  throw new Error('App Server entry 不得借 Electron executable 启动 Node 模式');
}
if (/process\.stdout/u.test(entry)) {
  throw new Error('App Server tiny entry 不得直接写 stdout');
}
if (Buffer.byteLength(cliRuntime, 'utf8') > 2 * 1024 * 1024) {
  throw new Error('CLI Runtime Host 超过 2 MiB，可能把完整 Backend 错打进父宿主');
}
for (const forbidden of [
  'initializeAppServerBackend',
  'modelCatalogRegistry',
  'node_modules/.pnpm/linkedom',
  'node_modules/@linnlabs/linnkit',
]) {
  if (cliRuntime.includes(forbidden)) {
    throw new Error(`CLI Runtime Host 不得内联 Backend 实现: ${forbidden}`);
  }
}
for (const bundle of [cliRuntime, ...artifacts.map(file => file.content)]) {
  if (/safeStorage|@napi-rs\/keyring|desktop\.credential_protection/u.test(bundle)) {
    throw new Error('产品运行时不得包含已退役的系统钥匙串凭据实现');
  }
}

if (/^\/\/ backend-watch-build$/mu.test(artifacts[0].content)) {
  console.log('[app-server-backend-boundary-guard] 监听构建是单文件，不检查启动时加载的模型 SDK、网页解析库和 sharp。');
  process.exit(0);
}

// 子进程只加载入口，不启动服务。独立管道返回实际读取的 CJS 文件，隔离模块初始化日志。
const loaded = JSON.parse(execFileSync(process.execPath, ['-e', `
  const fs = require('node:fs');
  const path = require('node:path');
  const entry = process.argv[1];
  console.log = console.info = console.error;
  require(entry);
  const files = Object.keys(require.cache);
  const chunks = files.filter(file => path.dirname(file) === path.dirname(entry));
  const sharpDir = path.sep + path.join('node_modules', 'sharp') + path.sep;
  fs.writeFileSync(1, JSON.stringify({
    chunks: chunks.map(file => path.basename(file)),
    sharp: files.some(file => file.includes(sharpDir)),
  }));
`, backendPath], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));

if (loaded.sharp) throw new Error('App Server 启动时加载了 sharp，请在实际处理图片时按需加载');

// 模型准入同步查询 Anthropic 档位。工具 schema 同步读取这四个图片 SDK 的参考图声明。
const synchronousInputs = [
  /^@ai-sdk\/anthropic\/dist\/internal\//u,
  /^@ai-sdk\/(?:provider|provider-utils|google|openai|openai-compatible|xai)\//u,
];
for (const { name, content } of artifacts) {
  if (!loaded.chunks.includes(name)) continue;
  const inputs = content.match(/^\/\/ backend-sdk-inputs (.+)$/mu);
  if (!inputs) throw new Error(`缺少后端分块来源：${name}`);
  const forbidden = JSON.parse(inputs[1]).filter(source => !synchronousInputs.some(rule => rule.test(source)));
  if (forbidden.length) {
    throw new Error(`App Server 启动时加载了模型 SDK 或网页解析库：${name} → ${forbidden.join(', ')}`);
  }
}

console.log('[app-server-backend-boundary-guard] Backend、CLI Host、tiny entry 与 stdout 边界有效。');

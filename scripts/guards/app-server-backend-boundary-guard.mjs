import fs from 'node:fs';
import path from 'node:path';
import { findRuntimePackageImports } from '../build/functions/findRuntimePackageImports.mjs';

const root = process.cwd();
const entryPath = path.join(root, 'dist', 'main', 'app-server-entry.cjs');
const backendPath = path.join(root, 'dist', 'main', 'app-server-backend.cjs');
const cliRuntimePath = path.join(root, 'dist', 'main', 'linnya-cli-runtime.cjs');
const fontScanPath = path.join(root, 'dist', 'main', 'app-server-font-scan.cjs');
const entry = fs.readFileSync(entryPath, 'utf8');
const backend = fs.readFileSync(backendPath, 'utf8');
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
if (/require\(["']electron["']\)/u.test(backend)) {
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
for (const bundle of [cliRuntime, backend]) {
  if (/safeStorage|@napi-rs\/keyring|desktop\.credential_protection/u.test(bundle)) {
    throw new Error('产品运行时不得包含已退役的系统钥匙串凭据实现');
  }
}

console.log('[app-server-backend-boundary-guard] Backend、CLI Host、tiny entry 与 stdout 边界有效。');

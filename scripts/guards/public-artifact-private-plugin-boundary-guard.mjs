import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readBackendArtifacts } from './functions/readBackendArtifacts.mjs';

const FORBIDDEN_HOST_ARTIFACT_FRAGMENTS = [
  'packages/plugins/sheet/src',
  'packages/plugins/supplystrata/src',
  'SHEET_BACKEND_AVAILABLE = true',
  'SUPPLYSTRATA_BACKEND_AVAILABLE = true',
  'SupplystrataStartResearchTool',
  // 根 package.json 若被 runtime import，esbuild 会把整份 scripts 一并内联。
  'test:conversation-semantic-gate',
];

export function analyzePublicHostArtifact(relativePath, content) {
  return FORBIDDEN_HOST_ARTIFACT_FRAGMENTS
    .filter(fragment => content.includes(fragment))
    .map(fragment => ({ file: relativePath, fragment }));
}

export function runPublicArtifactPrivatePluginBoundaryGuard(repoRoot = process.cwd()) {
  const main = 'dist/main/main.cjs';
  for (const relativePath of [main, 'dist/main/app-server-backend.cjs']) {
    if (!fs.existsSync(path.join(repoRoot, relativePath))) {
      throw new Error(`公开 Host 产物边界门禁缺少构建产物: ${relativePath}`);
    }
  }
  return [
    ...analyzePublicHostArtifact(main, fs.readFileSync(path.join(repoRoot, main), 'utf8')),
    ...readBackendArtifacts(repoRoot).flatMap(({ name, content }) =>
      analyzePublicHostArtifact(`dist/main/${name}`, content)),
  ];
}

function main() {
  const violations = runPublicArtifactPrivatePluginBoundaryGuard();
  if (violations.length === 0) {
    console.log('Public Host artifact/private plugin boundary guard passed');
    return;
  }

  console.error('公开 Host bundle 禁止内联私有插件实现或根 package.json：');
  for (const violation of violations) {
    console.error(`  ${violation.file}: ${violation.fragment}`);
  }
  process.exitCode = 1;
}

const currentFilePath = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === currentFilePath) {
  main();
}

import console from 'node:console';
import process from 'node:process';
import { readBackendBundle } from './functions/readBackendArtifacts.mjs';
import { findExternalProviderRuntimeRequires } from './functions/findExternalProviderRuntimeRequires.mjs';

const backendBundle = readBackendBundle();
const externalProviderRuntimeRequires = findExternalProviderRuntimeRequires(backendBundle);

if (externalProviderRuntimeRequires.length > 0) {
  console.error(
    '[backend-ai-sdk-runtime-guard] 后端 CJS bundle 遗留 AI SDK ESM 运行时 require：' +
      externalProviderRuntimeRequires.join(', ')
  );
  console.error(
    '[backend-ai-sdk-runtime-guard] App Server 使用 standalone Node CJS；AI SDK 必须在构建期内联转换。'
  );
  process.exit(1);
}

console.log('[backend-ai-sdk-runtime-guard] AI SDK 已内联到后端 CJS bundle。');

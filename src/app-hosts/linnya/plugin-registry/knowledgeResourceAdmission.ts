import { readPluginManifestForCleanup } from 'src/features/plugins/infrastructure/cleanup/pluginDataManifest';
import { registeredBackendPluginDirectories } from './registeredPluginDirectories';
import { pluginDiagnostics } from './diagnostics';
import { assertPluginRuntimeEnabled } from './pluginRuntimeAccess';
import { isTrustedBackendAssembly } from './backendAssemblyTrust';
import { ownsKnowledgeResources, requestsKnowledgeResources } from './knowledgeResourceOwnership';

/** 既有产品资料只交给同源官方 artifact；meta.builtin 和插件自报 ID 不构成授权。 */
export function assertKnowledgeResourceAdmission(pluginId: string): void {
  assertPluginRuntimeEnabled({ pluginId, pluginName: '知识库', action: '访问知识库资源' });
  if (!isTrustedKnowledgeResourceSource(pluginId))
    throw new Error('该插件来源不能接管已有知识库资料');
}

/** 产品装配事实也供启停使用，不能依赖当前 enabled 值或插件自报 builtin。 */
export function isTrustedKnowledgeResourceSource(pluginId: string): boolean {
  const trustedClaims = [...registeredBackendPluginDirectories.entries()].flatMap(([candidateId, directory]) => {
    const manifest = readPluginManifestForCleanup({ pluginId: candidateId, registeredPluginDirectory: directory })?.manifest;
    return manifest && requestsKnowledgeResources(manifest) && isTrustedBackendAssembly(directory, manifest)
      ? [manifest]
      : [];
  });
  if (trustedClaims.length > 1) {
    pluginDiagnostics.record({
      level: 'error',
      pluginId,
      capability: null,
      message: `多个可信插件申请知识库资料接管，已拒绝全部来源（count=${trustedClaims.length}）`,
    });
  }
  const [claim] = trustedClaims;
  return trustedClaims.length === 1 && claim?.id === pluginId && ownsKnowledgeResources(claim);
}

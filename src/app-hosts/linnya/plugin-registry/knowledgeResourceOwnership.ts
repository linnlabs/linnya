import type { PluginManifest } from '@app/schemas';
import legacyRootOwners from './definitions/legacyPluginDataRoots.json';

/** 资料根的迁移身份由产品批准。页面可以换槽或撤下，持久引用仍使用原有命名空间。 */
export function requestsKnowledgeResources(manifest: PluginManifest): boolean {
  return manifest.dataStorage.legacyRoots.includes('KnowledgeBase');
}

export function ownsKnowledgeResources(manifest: PluginManifest): boolean {
  return manifest.id === legacyRootOwners.KnowledgeBase && requestsKnowledgeResources(manifest);
}

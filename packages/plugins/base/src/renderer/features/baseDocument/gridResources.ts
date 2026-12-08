import { projectImageCatalog } from './projectImageCatalog';
import { pickImages, uploadImageFiles } from './pickImages';
import { errorToString } from '@linnya/foundation';
import { isSafeClickableUrl } from '../grid';
import type { BaseGridTableSource } from '../grid';
import {
  readAssignableAgents,
  readReferenceImageFields,
  searchRelationTargets,
  suggestGenerationColumnName,
} from '../rowWindowTransport';
import { isRecord } from '@linnya/foundation';

/** 地址只编码不透明资产身份，归属与内容完整性由 Desktop 媒体协议核对。 */
export function gridResources(
  translate: (key: string) => string,
  report: (message: string) => void
) {
  const catalog = projectImageCatalog(translate, report);
  return {
    ...catalog,
    uploadImageFiles,
    async pickImageAssets(request) {
      try {
        return await pickImages(request);
      } catch (error) {
        report(errorToString(error));
        return null;
      }
    },
    searchRelationTargets,
    listReferenceImageFields: readReferenceImageFields,
    suggestGenerationColumnName,
    async listAssigneeCandidates(containerId) {
      const agents = await readAssignableAgents(containerId);
      return [
        { actor: { kind: 'user', id: 'local' }, label: translate('base.document.localUser') },
        ...agents.map(agent => ({
          actor: { kind: 'agent' as const, id: agent.id },
          label: agent.displayName,
        })),
        { actor: { kind: 'external' }, label: translate('base.grid.assignee.external') },
      ];
    },
    resolveAssetUrl(id) {
      const thumbnail = catalog.thumbnail(id);
      if (thumbnail !== undefined) return thumbnail;
      const bytes = new TextEncoder().encode(id);
      return `media://load/asset-image/${btoa(String.fromCharCode(...bytes))
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '')}`;
    },
    async openExternalUrl(url) {
      if (!isSafeClickableUrl(url)) return;
      const system = 'electronAPI' in window ? window.electronAPI : undefined;
      if (!isRecord(system) || typeof system.openExternalUrl !== 'function') {
        report(translate('base.document.linkUnavailable'));
        return;
      }
      try {
        const result: unknown = await system.openExternalUrl(url);
        if (!isRecord(result) || result.success !== true)
          report(translate('base.document.linkUnavailable'));
      } catch {
        report(translate('base.document.linkUnavailable'));
      }
    },
  } satisfies Pick<
    BaseGridTableSource,
    | 'pickImageAssets'
    | 'uploadImageFiles'
    | 'listProjectImageAssets'
    | 'searchRelationTargets'
    | 'listReferenceImageFields'
    | 'suggestGenerationColumnName'
    | 'listAssigneeCandidates'
    | 'openExternalUrl'
    | 'resolveAssetUrl'
  >;
}

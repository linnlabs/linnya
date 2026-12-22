import { projectImageCatalog } from './projectImageCatalog';
import { pickImages, uploadImageFiles } from './pickImages';
import { errorToString } from '@linnya/foundation';
import { LOCAL_USER_ACTOR } from '../../../shared/definitions/columnTypes';
import { isSafeClickableUrl } from '../grid';
import type { BaseGridTableSource } from '../grid';
import {
  readAssignableAgents,
  readReferenceImageFields,
  searchRelationTargets,
  suggestGenerationColumnName,
} from '../rowWindowTransport';
import { resolveRendererAssetImageUrl } from '@plugin/renderer/imageAssetSource';
import { openRendererExternalLink } from '@plugin/renderer/workspaceNavigation';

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
        { actor: LOCAL_USER_ACTOR, label: translate('base.grid.assignee.user') },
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
      return resolveRendererAssetImageUrl(id);
    },
    async openExternalUrl(url) {
      if (!isSafeClickableUrl(url)) return;
      try {
        if (!(await openRendererExternalLink(url)))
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

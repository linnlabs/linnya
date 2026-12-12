import type { Database } from 'better-sqlite3';
import { registerDocumentAssetOwnership } from '@plugin/backend/documentAssetOwnership';
import type { DocumentTypeBackendDuplicateParams } from '@plugin/backend/documentTypeBackendHook';
import type { PluginWorkspaceServicePort } from '@plugin/backend/workspaceRuntime';
import { createWorkspaceWriteTransaction } from '@plugin/backend/workspaceWriteTransaction';
import { SLIDES_DOCUMENT_TYPE } from '@plugin/slides/shared/pluginMeta';
import { PresentationRepository } from '../../../persistence';
import { PresentationHistoryRepository } from '../../presentationSourceHistory';
import { PresentationImageBindingRepository, SLIDES_IMAGE_USAGE_HINT } from '../../presentationImageOwnership';
import { PresentationSvgGraphicBindingRepository, SLIDES_SVG_USAGE_HINT } from '../../presentationSvgGraphicOwnership';

export function duplicateSavedPresentation(
  db: Database,
  workspace: Pick<PluginWorkspaceServicePort, 'createNode'>,
  input: Pick<DocumentTypeBackendDuplicateParams, 'sourceDocumentId' | 'projectId' | 'parentId' | 'name'>,
): { readonly documentId: string } | null {
  const documents = new PresentationRepository(db);
  return createWorkspaceWriteTransaction(db, () => {
    const source = documents.readCurrentMaterialization(input.sourceDocumentId);
    if (!source) return null;

    const documentId = workspace.createNode({
      type: SLIDES_DOCUMENT_TYPE,
      projectId: input.projectId,
      parentId: input.parentId,
      name: input.name,
    }).id;
    const { revisionId } = documents.insertPresentationCopy(documentId, input.name, source);
    const history = new PresentationHistoryRepository(db);
    history.inheritContext(source.current_revision_id, revisionId);

    // 只接管保存版的可达资产，旧版本和未通过编译的稿件可能还有其他绑定。
    const assets = history.listRevisionAssets(revisionId);
    const imageIds = assets.filter(asset => asset.kind === 'image').map(asset => asset.assetId);
    const svgIds = assets.filter(asset => asset.kind === 'svg').map(asset => asset.assetId);
    new PresentationImageBindingRepository(db).copyBindings(input.sourceDocumentId, documentId, imageIds);
    new PresentationSvgGraphicBindingRepository(db).copyBindings(input.sourceDocumentId, documentId, svgIds);
    registerDocumentAssetOwnership({ database: db, documentId, assetIds: imageIds, usageHint: SLIDES_IMAGE_USAGE_HINT });
    registerDocumentAssetOwnership({ database: db, documentId, assetIds: svgIds, usageHint: SLIDES_SVG_USAGE_HINT });
    return { documentId };
  })();
}

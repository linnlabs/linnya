import { WorkspaceService } from 'src/electron-main/services/workspace/workspace';
import { createWorkspaceMutationPublisher } from 'src/features/workspace/orchestration/workspaceMutationPublisherRegistry';
import { extractMarkdownBlocks, previewMarkdownBlockExtraction, type ExtractionPorts } from '../../../application/markdown-block-extraction';
import type { BackendRuntimeOwner } from '../../../backend-runtime/orchestration/backendRuntimeOwner';
import type { BackendRendererRequestRegistryPort } from '../definitions/backendRendererRequest';

/** 编辑器块菜单的“抽成新笔记”：只给 Host 自己的界面用，不进插件门面。 */
export function registerMarkdownBlockExtractionRequests(owner: BackendRuntimeOwner, registry: BackendRendererRequestRegistryPort): void {
  const service = owner.getServices().databaseService;
  if (!service) throw new Error('Markdown block extraction requires database service');
  const db = service.getDb();
  const ports = (): ExtractionPorts => {
    const publisher = createWorkspaceMutationPublisher();
    const workspace = new WorkspaceService(db, { mutationPublisher: publisher });
    return {
      publisher,
      workspace: {
        listFolderIds: projectId => workspace.listFolders(projectId).map(folder => folder.id),
        createAvailableSiblingName: params => workspace.createAvailableSiblingName(params),
        createMarkdownNode: params => workspace.createDocument(params.projectId, params.name, params.parentId, 'document'),
      },
    };
  };
  registry.handle('markdown-block-extraction:preview', value => previewMarkdownBlockExtraction(db, value));
  registry.handle('markdown-block-extraction:extract', value => extractMarkdownBlocks(db, value, ports()));
}

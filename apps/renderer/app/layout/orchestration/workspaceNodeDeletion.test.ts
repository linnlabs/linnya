import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  beginProjectFileNavigation, cancelProjectFileNavigation, readPendingProjectFileNodeType, trackInitialDocumentRegistration,
} from './projectFileNavigationIntent';
import { WorkspaceOperationError } from '@/domains/workspace/definitions/workspaceOperationError';
import type { WorkspaceNode } from '@/domains/workspace/definitions/workspaceTree';
import {
  createWorkspaceNodeDeletion,
  handleWorkspaceNodeDeletedMutation,
} from './workspaceNodeDeletion';

const mocks = vi.hoisted(() => ({
  previewReferences: vi.fn(),
  confirm: vi.fn(),
  projectTree: [] as WorkspaceNode[],
  activeDocument: null as { id: string; projectId: string; type: string } | null,
  sidebarMode: 'files',
  sceneKind: 'workspace',
  deleteNode: vi.fn<() => Promise<string[]>>(),
  openDocument: vi.fn(async () => undefined),
  openEmptyProjectFiles: vi.fn(async () => undefined),
  showEmptyProjectFilesAfterRemoval: vi.fn(),
  deactivateIfActiveDocument: vi.fn(async () => undefined),
  selectSingle: vi.fn(),
  clearSelection: vi.fn(),
  getRecentDocuments: vi.fn(),
  removeDeletedDocumentTabs: vi.fn(),
}));

vi.mock('@plugin/renderer/documentReferences', () => ({ previewDocumentDeletionReferences: mocks.previewReferences }));
vi.mock('@/shared/composables/confirmDialog', () => ({ confirm: mocks.confirm }));
vi.mock('@/domains/workspace/ui/useWorkspaceLocalization', () => ({ useWorkspaceLocalization: () => ({ workspaceMessage: (key: string, parameters?: unknown) => `${key}:${JSON.stringify(parameters)}` }) }));

vi.mock('@/domains/workspace/tree', () => ({
  useWorkspaceTree: () => ({
    projectTree: mocks.projectTree,
    deleteNode: mocks.deleteNode,
    findNodeById: vi.fn(() => null),
    reloadActiveProjectTree: vi.fn(async () => undefined),
    loadNodeChildren: vi.fn(async () => undefined),
  }),
}));

vi.mock('@/app/layout/store/layoutStore', () => ({
  useLayoutStore: () => ({
    state: { scene: { kind: mocks.sceneKind }, activeDocument: mocks.activeDocument, sidebarMode: mocks.sidebarMode },
    closeDocument: vi.fn(),
  }),
}));

vi.mock('@/domains/workspace/store/WorkspaceSelectionStore', () => ({
  useWorkspaceSelectionStore: () => ({
    selectSingle: mocks.selectSingle,
    clearSelection: mocks.clearSelection,
  }),
}));

vi.mock('@/domains/workspace/services/file-manager', () => ({
  deactivateIfActiveDocument: mocks.deactivateIfActiveDocument,
}));

vi.mock('@/app/plugins/enabledPluginsStore', () => ({
  useEnabledPluginsStore: () => ({
    enabledPluginIds: new Set(['platform']),
    states: [],
  }),
}));

vi.mock('@/app/plugins/registry', () => ({
  resolveDocumentTypeByNodeType: (nodeType: string) => nodeType === 'document'
    ? {
        state: 'enabled',
        documentType: { activeDocumentType: 'editor' },
      }
    : { state: 'unknown', nodeType },
}));

vi.mock('@/shared/ports/workspaceNavigationPort', () => ({
  getWorkspaceNavigationPort: () => ({
    openDocument: mocks.openDocument,
    openEmptyProjectFiles: mocks.openEmptyProjectFiles,
  }),
}));

vi.mock('@/shared/ipc/workspaceGateway', () => ({
  workspaceGateway: {
    'get-recent-documents': mocks.getRecentDocuments,
  },
}));

vi.mock('./documentTabs', () => ({
  removeDeletedDocumentTabs: mocks.removeDeletedDocumentTabs,
}));

vi.mock('./workspaceNavigation', () => ({
  showEmptyProjectFilesAfterRemoval: mocks.showEmptyProjectFilesAfterRemoval,
}));

function node(id: string, type = 'document'): WorkspaceNode {
  return {
    id,
    name: id,
    type,
    projectId: 'project-1',
    parentId: null,
    children: null,
    isExpanded: false,
    depth: 0,
  };
}

describe('workspaceNodeDeletion', () => {
  beforeEach(() => {
    mocks.removeDeletedDocumentTabs.mockReset().mockReturnValue(null);
    mocks.previewReferences.mockReset();
    mocks.previewReferences.mockResolvedValue({ referenceCount: 0, referencingDocumentCount: 0, documents: [] });
    mocks.confirm.mockReset(); mocks.confirm.mockResolvedValue(true);
    mocks.projectTree = [];
    mocks.activeDocument = null;
    mocks.sceneKind = 'workspace';
    mocks.sidebarMode = 'files';
    mocks.deleteNode.mockReset();
    mocks.openDocument.mockClear();
    mocks.openEmptyProjectFiles.mockClear();
    mocks.showEmptyProjectFilesAfterRemoval.mockClear();
    mocks.deactivateIfActiveDocument.mockClear();
    mocks.selectSingle.mockClear();
    mocks.clearSelection.mockClear();
    mocks.getRecentDocuments.mockReset();
    mocks.getRecentDocuments.mockResolvedValue({ success: true, data: [] });
  });

  it('删除被拒时给出后端说明的原因；没有原因时说删除失败，不露出内部报错', async () => {
    mocks.projectTree = [node('gone'), node('locked')];
    mocks.deleteNode
      .mockRejectedValueOnce(new WorkspaceOperationError({
        error: 'Workspace node not found: gone',
        userMessage: { key: 'workspace.sidebar.node.notFound' },
      }))
      .mockRejectedValueOnce(new Error('SQLITE_BUSY: database is locked'));
    const result = await createWorkspaceNodeDeletion().deleteNodes([
      { id: 'gone', parentId: null }, { id: 'locked', parentId: null },
    ]);
    expect(result.failures).toEqual([
      { nodeId: 'gone', message: expect.stringContaining('workspace.sidebar.node.notFound') },
      { nodeId: 'locked', message: expect.stringContaining('workspace.sidebar.node.deleteFailed') },
    ]);
  });

  it('启动登记未完成时点文件优先于自动选最近页，离开列表取消等待的点击', async () => {
    let finishRegistration = () => {};
    const registration = trackInitialDocumentRegistration(
      new Promise<void>(resolve => { finishRegistration = resolve; }),
    );
    const automatic = createWorkspaceNodeDeletion().ensureProjectPageSelection('p1');
    const first = beginProjectFileNavigation();
    const last = beginProjectFileNavigation('document');
    expect(mocks.getRecentDocuments).not.toHaveBeenCalled();
    expect(first.isCurrent()).toBe(false);
    expect(last.isCurrent()).toBe(true);
    expect(readPendingProjectFileNodeType()).toBe('document');
    cancelProjectFileNavigation();
    expect(readPendingProjectFileNodeType()).toBeUndefined();
    finishRegistration();
    await Promise.all([registration, automatic, last.ready]);
    expect(last.isCurrent()).toBe(false);
    expect(mocks.openEmptyProjectFiles).not.toHaveBeenCalled();
    expect(mocks.openDocument).not.toHaveBeenCalled();
  });

  it('最近文件查询返回前已点另一份文件，保留后点的选择', async () => {
    const automatic = createWorkspaceNodeDeletion().ensureProjectPageSelection('p1');
    expect(mocks.getRecentDocuments).toHaveBeenCalledOnce();
    beginProjectFileNavigation();
    await automatic;
    expect(mocks.clearSelection).not.toHaveBeenCalled();
    expect(mocks.openEmptyProjectFiles).not.toHaveBeenCalled();
  });

  it('删除当前 page 后关闭旧会话并打开上方最近 page', async () => {
    mocks.projectTree = [node('doc-1'), node('image-1', 'asset_image'), node('doc-2')];
    mocks.activeDocument = { id: 'doc-2', projectId: 'project-1', type: 'editor' };
    mocks.deleteNode.mockResolvedValue(['doc-2']);

    const result = await createWorkspaceNodeDeletion().deleteNodes([{
      id: 'doc-2',
      parentId: null,
    }]);

    expect(result.failures).toEqual([]);
    expect(mocks.deactivateIfActiveDocument).toHaveBeenCalledWith('doc-2');
    expect(mocks.openDocument).toHaveBeenCalledWith(expect.objectContaining({
      documentId: 'doc-1',
      type: 'editor',
    }));
    expect(mocks.selectSingle).toHaveBeenCalledWith('doc-1');
  });

  it('只剩图片时清空 selection 并展示暂无文件', async () => {
    mocks.projectTree = [node('doc-1'), node('image-1', 'asset_image')];
    mocks.activeDocument = { id: 'doc-1', projectId: 'project-1', type: 'editor' };
    mocks.deleteNode.mockResolvedValue(['doc-1']);

    await createWorkspaceNodeDeletion().deleteNodes([{
      id: 'doc-1',
      parentId: null,
    }]);

    expect(mocks.openDocument).not.toHaveBeenCalled();
    expect(mocks.clearSelection).toHaveBeenCalled();
    expect(mocks.showEmptyProjectFilesAfterRemoval).toHaveBeenCalledWith('project-1');
  });

  it('删除非当前 page 时保持当前 page，不重启 runtime', async () => {
    mocks.projectTree = [node('doc-1'), node('doc-2')];
    mocks.activeDocument = { id: 'doc-1', projectId: 'project-1', type: 'editor' };
    mocks.deleteNode.mockResolvedValue(['doc-2']);

    await createWorkspaceNodeDeletion().deleteNodes([{
      id: 'doc-2',
      parentId: null,
    }]);

    expect(mocks.deactivateIfActiveDocument).not.toHaveBeenCalled();
    expect(mocks.openDocument).not.toHaveBeenCalled();
    expect(mocks.selectSingle).toHaveBeenCalledWith('doc-1');
  });

  it('Agent 触发的外部删除也根据 deletedNodeIds 切换 active page', async () => {
    mocks.projectTree = [node('doc-before'), node('doc-external')];
    mocks.activeDocument = { id: 'doc-external', projectId: 'project-1', type: 'editor' };

    await handleWorkspaceNodeDeletedMutation({
      type: 'workspace.node.deleted',
      mutationId: 'external-delete',
      projectId: 'project-1',
      nodeId: 'doc-external',
      nodeType: 'document',
      parentId: null,
      name: 'doc-external',
      deletedNodeIds: ['doc-external'],
    });

    expect(mocks.deactivateIfActiveDocument).toHaveBeenCalledWith('doc-external');
    expect(mocks.openDocument).toHaveBeenCalledWith(expect.objectContaining({
      documentId: 'doc-before',
    }));
  });
  it('删除当前 page 时优先回到最近用过的标签', async () => {
    mocks.projectTree = [node('doc-before'), node('doc-active'), node('doc-tab')];
    mocks.activeDocument = { id: 'doc-active', projectId: 'project-1', type: 'editor' };
    mocks.deleteNode.mockResolvedValue(['doc-active']);
    mocks.removeDeletedDocumentTabs.mockReturnValue({
      id: 'doc-tab', type: 'editor', projectId: 'project-1', displayName: 'doc-tab', parentId: null,
    });

    await createWorkspaceNodeDeletion().deleteNodes([{ id: 'doc-active', parentId: null }]);

    expect(mocks.removeDeletedDocumentTabs).toHaveBeenCalledWith('project-1', new Set(['doc-active']), true);
    expect(mocks.openDocument).toHaveBeenCalledTimes(1);
    expect(mocks.openDocument).toHaveBeenCalledWith(expect.objectContaining({ documentId: 'doc-tab', type: 'editor' }));
    expect(mocks.selectSingle).toHaveBeenCalledWith('doc-tab');
  });
  it('adds backlink risk to a single confirmation and cancellation leaves deletion and navigation untouched', async () => {
    mocks.projectTree = [node('target')];
    mocks.previewReferences.mockResolvedValue({ referenceCount: 4, referencingDocumentCount: 1, documents: [{ sourceDocumentId: 'source', title: 'Source title', nodeType: 'canvas', referenceCount: 4 }] });
    mocks.confirm.mockResolvedValue(false);
    const result = await createWorkspaceNodeDeletion().deleteNodes([{ id: 'target', parentId: null }], { title: 'Delete', message: 'Original confirmation' });
    expect(result).toEqual({ cancelled: true, deletedNodeIds: [], failures: [] });
    expect(mocks.confirm).toHaveBeenCalledOnce(); expect(mocks.confirm.mock.calls[0][0]).toMatchObject({ message: 'Original confirmation', sections: [{ items: ['Source title'] }], riskMessage: expect.stringContaining('"references":4') });
    expect(mocks.deleteNode).not.toHaveBeenCalled(); expect(mocks.openDocument).not.toHaveBeenCalled();
  });
  it('cannot delete after a failed reference preview', async () => {
    mocks.previewReferences.mockRejectedValue(new Error('Read failed'));
    await expect(createWorkspaceNodeDeletion().deleteNodes([{ id: 'target', parentId: null }])).rejects.toThrow('Read failed');
    expect(mocks.deleteNode).not.toHaveBeenCalled();
  });


  it('整页上删除文件只更新标签，切到文件列表也不自动打开文件', async () => {
    mocks.sceneKind = 'project-overview';
    mocks.projectTree = [node('doc-1'), node('doc-2')];
    mocks.deleteNode.mockResolvedValue(['doc-1']);
    const deletion = createWorkspaceNodeDeletion();

    await deletion.deleteNodes([{ id: 'doc-1', parentId: null }]);
    await deletion.ensureProjectPageSelection('project-1');

    expect(mocks.removeDeletedDocumentTabs).toHaveBeenCalledWith('project-1', new Set(['doc-1']), false);
    expect(mocks.openDocument).not.toHaveBeenCalled();
    expect(mocks.openEmptyProjectFiles).not.toHaveBeenCalled();
    expect(mocks.showEmptyProjectFilesAfterRemoval).not.toHaveBeenCalled();
  });
});

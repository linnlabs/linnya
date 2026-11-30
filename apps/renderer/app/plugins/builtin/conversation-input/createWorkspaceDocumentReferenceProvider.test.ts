import { describe, expect, it, vi } from 'vitest';
import type { Component } from 'vue';
import type { DocumentReferenceCandidate } from '@app/schemas';
import {
  createWorkspaceDocumentReferenceProvider,
  type WorkspaceDocumentReferenceProviderPorts,
} from './createWorkspaceDocumentReferenceProvider';

const DocumentIcon: Component = { name: 'DocumentIcon' };
const SheetIcon: Component = { name: 'SheetIcon' };

function document(documentId: string, title: string, nodeType = 'document'): DocumentReferenceCandidate {
  return { documentId, title, nodeType, projectId: 'project-1', path: `workspace:/${title}` };
}

/** 模拟后端：整个项目按名称包含匹配，保持给定的最近打开顺序。 */
function createPorts(
  documents: readonly DocumentReferenceCandidate[],
  overrides: Partial<WorkspaceDocumentReferenceProviderPorts> = {},
): WorkspaceDocumentReferenceProviderPorts {
  return {
    getCurrentProjectId: () => 'project-1',
    searchDocuments: vi.fn(async ({ keyword, limit }) => documents
      .filter(item => item.title.toLowerCase().includes(keyword.toLowerCase()))
      .slice(0, limit)),
    resolveDocumentType: (nodeType) => {
      if (nodeType === 'document') return { label: 'Document', icon: DocumentIcon };
      if (nodeType === 'sheet') return { label: 'Sheet', icon: SheetIcon };
      return null;
    },
    ...overrides,
  };
}

describe('createWorkspaceDocumentReferenceProvider', () => {
  it('按名称在整个项目里查可用的文档类型，并构造稳定 VFS inode 引用', async () => {
    // Roadmap 在一个从没展开过的文件夹里：候选来自后端查询，不依赖侧栏已加载的文件树。
    const ports = createPorts([
      document('doc-9', 'Old roadmap notes'),
      document('doc-1', 'Roadmap'),
      document('asset-1', 'Roadmap.png', 'asset_image'),
      document('sheet-1', 'Budget', 'sheet'),
    ]);
    const provider = createWorkspaceDocumentReferenceProvider(ports);

    const candidates = await provider.query({ keyword: ' road ', limit: 10 });

    expect(ports.searchDocuments).toHaveBeenCalledWith({ projectId: 'project-1', keyword: 'road', limit: 10 });
    expect(candidates).toEqual([
      expect.objectContaining({ id: 'doc-9', label: 'Old roadmap notes', score: 100 }),
      expect.objectContaining({
        id: 'doc-1',
        label: 'Roadmap',
        description: 'Document',
        icon: DocumentIcon,
        score: 200,
      }),
    ]);
    expect(provider.resolveReference(candidates[1])).toEqual({
      pluginId: 'platform',
      kind: 'workspace-document',
      label: 'Roadmap',
      previewText: 'Roadmap',
      text: 'Workspace document reference: "Roadmap" (inode="workspace:doc-1"). Use read_file with this inode and view="document" to read the latest content before answering.',
      metadata: {
        documentId: 'doc-1',
        inode: 'workspace:doc-1',
        projectId: 'project-1',
        documentType: 'document',
      },
    });
  });

  it('空关键字按后端给的最近打开顺序列出当前项目的文档', async () => {
    const ports = createPorts([
      document('sheet-1', 'Budget', 'sheet'),
      document('doc-2', 'Notes'),
      document('doc-1', 'Roadmap'),
      document('doc-3', 'Later'),
    ]);
    const provider = createWorkspaceDocumentReferenceProvider(ports);

    const candidates = await provider.query({ keyword: '', limit: 3 });

    expect(candidates.map(candidate => candidate.id)).toEqual(['sheet-1', 'doc-2', 'doc-1']);
    expect(candidates.every(candidate => candidate.score === 0)).toBe(true);
  });

  it('查询期间切换了项目时不返回旧项目的候选', async () => {
    let currentProjectId: string | null = 'project-1';
    const ports = createPorts([document('doc-1', 'Roadmap')], {
      getCurrentProjectId: () => currentProjectId,
      searchDocuments: async () => {
        currentProjectId = 'project-2';
        return [document('doc-1', 'Roadmap')];
      },
    });

    expect(await createWorkspaceDocumentReferenceProvider(ports).query({ keyword: 'road' })).toEqual([]);
  });

  it('拒绝在项目切换后解析旧候选', async () => {
    let currentProjectId: string | null = 'project-1';
    const ports = createPorts(
      [document('doc-1', 'Roadmap')],
      { getCurrentProjectId: () => currentProjectId },
    );
    const provider = createWorkspaceDocumentReferenceProvider(ports);
    const [candidate] = await provider.query({ keyword: 'road', limit: 10 });

    currentProjectId = 'project-2';

    expect(() => provider.resolveReference(candidate)).toThrow('候选所属项目已切换');
  });
});

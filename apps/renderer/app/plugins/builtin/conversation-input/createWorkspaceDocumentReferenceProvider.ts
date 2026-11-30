import type { Component } from 'vue';
import type {
  ConversationReferenceCandidate,
  ConversationReferenceProviderContribution,
} from '@linnya/plugin-host-contract/renderer';
import type { DocumentReferenceCandidate } from '@app/schemas';

export const WORKSPACE_DOCUMENT_REFERENCE_PROVIDER_ID = 'workspace-document';
export const WORKSPACE_DOCUMENT_REFERENCE_KIND = 'workspace-document';

interface WorkspaceDocumentTypePresentation {
  readonly label: string;
  readonly icon: Component;
}

export interface WorkspaceDocumentReferenceProviderPorts {
  readonly getCurrentProjectId: () => string | null;
  /**
   * 当前项目里按名称查文档；关键字为空时按最近打开的顺序返回。
   * 用的是与正文行内 @ 相同的后端查询，覆盖整个项目。不能改回读侧栏的文件树：
   * 文件树按展开懒加载，没展开过的文件夹里的文档不在里面，会搜不到。
   */
  readonly searchDocuments: (input: {
    readonly projectId: string;
    readonly keyword: string;
    readonly limit: number;
  }) => Promise<readonly DocumentReferenceCandidate[]>;
  readonly resolveDocumentType: (nodeType: string) => WorkspaceDocumentTypePresentation | null;
}

interface WorkspaceDocumentCandidateSource {
  readonly id: string;
  readonly name: string;
  readonly nodeType: string;
  readonly projectId: string;
  readonly score: number;
}

interface WorkspaceDocumentReferenceCandidate extends ConversationReferenceCandidate {
  readonly projectId: string;
  readonly documentType: string;
}

function normalizeSearchText(value: string): string {
  return value.trim().toLocaleLowerCase();
}

function scoreNameMatch(label: string, keyword: string): number {
  const normalizedLabel = normalizeSearchText(label);
  const normalizedKeyword = normalizeSearchText(keyword);
  if (!normalizedKeyword) return 0;
  if (normalizedLabel === normalizedKeyword) return 300;
  if (normalizedLabel.startsWith(normalizedKeyword)) return 200;
  if (normalizedLabel.includes(normalizedKeyword)) return 100;
  return 0;
}

function toCandidate(
  source: WorkspaceDocumentCandidateSource,
  ports: WorkspaceDocumentReferenceProviderPorts,
): WorkspaceDocumentReferenceCandidate | null {
  const documentType = ports.resolveDocumentType(source.nodeType);
  if (!documentType) return null;
  return {
    id: source.id,
    label: source.name,
    description: documentType.label,
    icon: documentType.icon,
    projectId: source.projectId,
    documentType: source.nodeType,
    score: source.score,
  };
}

function buildWorkspaceDocumentReferenceText(label: string, inode: string): string {
  return `Workspace document reference: "${label}" (inode="${inode}"). `
    + 'Use read_file with this inode and view="document" to read the latest content before answering.';
}

function readWorkspaceDocumentCandidate(
  candidate: ConversationReferenceCandidate,
): WorkspaceDocumentReferenceCandidate {
  if (
    'projectId' in candidate
    && typeof candidate.projectId === 'string'
    && 'documentType' in candidate
    && typeof candidate.documentType === 'string'
  ) {
    return {
      ...candidate,
      projectId: candidate.projectId,
      documentType: candidate.documentType,
    };
  }
  throw new Error('[workspaceDocumentReferenceProvider] 候选缺少 projectId/documentType');
}

export function createWorkspaceDocumentReferenceProvider(
  ports: WorkspaceDocumentReferenceProviderPorts,
): ConversationReferenceProviderContribution {
  return {
    pluginId: 'platform',
    id: WORKSPACE_DOCUMENT_REFERENCE_PROVIDER_ID,
    priority: 100,
    isAvailable: () => ports.getCurrentProjectId() !== null,
    query: async ({ keyword, limit = 20 }) => {
      const projectId = ports.getCurrentProjectId();
      if (!projectId) return [];

      const documents = await ports.searchDocuments({ projectId, keyword: keyword.trim(), limit });
      // 查询期间切了项目：旧项目的候选不能出现在新项目的列表里。
      if (ports.getCurrentProjectId() !== projectId) return [];
      return documents
        .map(document => toCandidate({
          id: document.documentId,
          name: document.title,
          nodeType: document.nodeType,
          projectId,
          // 完全匹配、开头匹配排前；同档保持后端给的最近打开顺序。
          score: scoreNameMatch(document.title, keyword),
        }, ports))
        .filter((candidate): candidate is WorkspaceDocumentReferenceCandidate => candidate !== null);
    },
    resolveReference: (candidate) => {
      const workspaceCandidate = readWorkspaceDocumentCandidate(candidate);
      if (ports.getCurrentProjectId() !== workspaceCandidate.projectId) {
        throw new Error('[workspaceDocumentReferenceProvider] 候选所属项目已切换');
      }
      const inode = `workspace:${workspaceCandidate.id}`;
      return {
        pluginId: 'platform',
        kind: WORKSPACE_DOCUMENT_REFERENCE_KIND,
        label: workspaceCandidate.label,
        previewText: workspaceCandidate.label,
        text: buildWorkspaceDocumentReferenceText(workspaceCandidate.label, inode),
        metadata: {
          documentId: workspaceCandidate.id,
          inode,
          projectId: workspaceCandidate.projectId,
          documentType: workspaceCandidate.documentType,
        },
      };
    },
  };
}

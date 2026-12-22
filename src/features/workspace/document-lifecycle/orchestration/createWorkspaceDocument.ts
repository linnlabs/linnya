import type {
  WorkspaceDocumentCreateResult,
  WorkspaceDocumentLifecycleNodePort,
  WorkspaceDocumentLifecycleProviderResolver,
} from '../definitions/workspaceDocumentLifecycle';
import {
  normalizeWorkspaceDocumentCitations,
  normalizeWorkspaceDocumentAnswerConversationId,
  normalizeWorkspaceDocumentMarkdown,
  normalizeWorkspaceDocumentName,
  normalizeWorkspaceDocumentNameConflict,
  normalizeWorkspaceDocumentType,
} from '../functions/normalizeWorkspaceDocumentCreateInput';
import { resolveWorkspaceDocumentLifecycleProvider } from '../functions/resolveWorkspaceDocumentLifecycleProvider';

export interface CreateWorkspaceDocumentParams {
  readonly workspace: WorkspaceDocumentLifecycleNodePort;
  readonly resolveProvider: WorkspaceDocumentLifecycleProviderResolver;
  readonly projectId: string;
  readonly parentId: string | null;
  readonly name: unknown;
  readonly rawType?: unknown;
  readonly markdown?: unknown;
  readonly citationHydration?: unknown;
  readonly answerConversationId?: unknown;
  readonly nameConflict?: unknown;
}

export async function createWorkspaceDocument(
  params: CreateWorkspaceDocumentParams,
): Promise<WorkspaceDocumentCreateResult> {
  const documentType = normalizeWorkspaceDocumentType(params.rawType);
  const provider = resolveWorkspaceDocumentLifecycleProvider({
    documentType,
    operation: 'create',
    resolveProvider: params.resolveProvider,
  });
  if (!provider.create) {
    throw new Error(`${provider.displayName} 不支持创建文档。`);
  }
  const desiredName = normalizeWorkspaceDocumentName({
    value: params.name,
    provider,
  });
  const initialMarkdown = normalizeWorkspaceDocumentMarkdown(params.markdown);
  const initialCitations = normalizeWorkspaceDocumentCitations(params.citationHydration);
  const initialAnswerConversationId = normalizeWorkspaceDocumentAnswerConversationId(params.answerConversationId);
  // reject 时不改名：节点创建处的同级重名检查会抛出重名错误，调用方据此保留用户填的名字。
  const name = normalizeWorkspaceDocumentNameConflict(params.nameConflict) === 'reject'
    ? desiredName
    : params.workspace.createAvailableSiblingName({
        projectId: params.projectId,
        parentId: params.parentId,
        desiredName,
      });
  return provider.create({
    projectId: params.projectId,
    parentId: params.parentId,
    name,
    ...(initialMarkdown === undefined ? {} : { initialMarkdown }),
    ...(initialCitations === undefined ? {} : { initialCitations }),
    ...(initialAnswerConversationId === undefined ? {} : { initialAnswerConversationId }),
  });
}

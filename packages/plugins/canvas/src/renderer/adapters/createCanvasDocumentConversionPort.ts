import { JsonValueSchema } from '@app/schemas';
import { serializeEmbeddedMarkdown } from '@plugin/renderer/embeddedMarkdownEditor';
import {
  createWorkspaceDocument,
  deleteWorkspaceDocument,
  getCurrentWorkspaceProjectId,
  listWorkspaceFolders,
  type OperationResult,
} from '@plugin/renderer/workspaceRuntime';
import type { CanvasDocumentConversionPort } from '../features/documentConversion';
import { CanvasUserError } from '../features/localization';

type WorkspaceFailure = Extract<OperationResult, { success: false }>;

/** 宿主失败带已本地化的说明（重名、无权限等）时原样给用户；没有说明的是内部细节，交给画布通用提示。 */
function throwWorkspaceFailure(failure: WorkspaceFailure): never {
  if (failure.userMessage?.fallback)
    throw new CanvasUserError(failure.userMessage.fallback, failure.error);
  throw new Error(failure.error);
}

export function createCanvasDocumentConversionPort(): CanvasDocumentConversionPort {
  return {
    readProjectId: getCurrentWorkspaceProjectId,
    async listFolders(input) {
      const listed = await listWorkspaceFolders(input);
      if (!listed.success) throwWorkspaceFailure(listed);
      return listed.data;
    },
    async createDocument(input) {
      // 重名不自动加序号：用户在面板里填的名字就是文件名，重名时留着草稿让他改。
      const created = await createWorkspaceDocument({
        ...input,
        type: 'document',
        nameConflict: 'reject',
      });
      if (!created.success) throwWorkspaceFailure(created);
      return created.data.documentId;
    },
    async deleteDocument(documentId) {
      const removed = await deleteWorkspaceDocument({ documentId });
      if (!removed.success) throwWorkspaceFailure(removed);
    },
    toMarkdown: content => serializeEmbeddedMarkdown(JsonValueSchema.parse(content)),
  };
}

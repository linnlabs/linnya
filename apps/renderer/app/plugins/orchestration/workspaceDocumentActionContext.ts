import { readDocumentReference } from '@plugin/renderer/documentReferences';
import { getActiveFileSession } from '@/domains/workspace/services/file-manager';
import { useUIStore } from '@/shared/stores/ui';
import { useNavigationScope } from '@/app/navigation';
import { workspaceGateway } from '@/shared/ipc/workspaceGateway';
import { createDocumentActionContext, type DocumentActionTarget } from './createDocumentActionContext';

export function freezeWorkspaceDocumentActionContext(target: DocumentActionTarget) {
  return createDocumentActionContext(target, {
    readPresentation: ({ projectId, documentId }) => readDocumentReference({ projectId, documentId }),
    readActiveMarkdown(identity) {
      if (getActiveFileSession()?.documentId !== identity.documentId
        || useNavigationScope().currentProjectId !== identity.projectId) return null;
      const editor = useUIStore().getEditor();
      if (!editor) return null;
      // 在任何 await 之前同步锁定不可变 ProseMirror 文档快照，再按需加载序列化模块。
      const snapshotDoc = editor.state.doc;
      return import('@/shared/utils/markdownSerializer').then(({ createMarkdownSerializer }) => (
        createMarkdownSerializer({ escapeSpecialChars: false }).serialize(snapshotDoc)
      ));
    },
    async readPersistedMarkdown(identity) {
      const result = await workspaceGateway['read-document']({ documentId: identity.documentId });
      if (!result.success) throw new Error(result.error);
      const [{ parseMarkdownDocumentForExport }, { createMarkdownSerializer }] = await Promise.all([
        import('@/domains/editor/document-export'),
        import('@/shared/utils/markdownSerializer'),
      ]);
      const document = await parseMarkdownDocumentForExport(result.data.content);
      return createMarkdownSerializer({ escapeSpecialChars: false }).serialize(document);
    },
  });
}

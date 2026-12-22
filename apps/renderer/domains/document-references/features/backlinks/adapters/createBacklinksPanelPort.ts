import { DocumentBacklinkOccurrencesSchema, DocumentMentionLinkResultSchema } from '@app/schemas';
import { readDocumentReference } from '@plugin/renderer/documentReferences';
import { subscribeToWorkspaceMutation } from '@shared/ipc/workspaceMutationSubscription';
import type { BacklinksPanelPort, BacklinksPanelScope, OpenBacklinkOccurrence } from '../definitions/backlinksPanel';

/**
 * 按处列出与“设为引用”走 Host 内部通道，不进插件门面（插件用按来源文档聚合的分页列表）。
 */
export function createBacklinksPanelPort(scope: BacklinksPanelScope, openOccurrence: OpenBacklinkOccurrence): BacklinksPanelPort {
  return {
    list: async request => DocumentBacklinkOccurrencesSchema.parse(await window.electronAPI['document-references:occurrences'](request)),
    link: async request => DocumentMentionLinkResultSchema.parse(await window.electronAPI['document-references:link-mention'](request)),
    subscribe: listener => subscribeToWorkspaceMutation(event => {
      // 评论不影响谁引用了这份文档。
      if (event.type !== 'workspace.comments.updated') listener();
    }),
    async open(target) {
      // 列表打开后来源可能已移动/删除；导航前重新核对项目，不能沿缓存标题打开越界文档。
      // 目标自己也重新读：“回到”按钮上写的是它当前的名字。
      const [source, origin] = await Promise.all([
        readDocumentReference({ projectId: scope.projectId, documentId: target.sourceDocumentId }),
        readDocumentReference(scope),
      ]);
      if (!source.nodeType || (source.status !== 'available' && source.status !== 'plugin_unavailable'))
        throw new Error('Backlink source is no longer accessible');
      await openOccurrence({
        projectId: scope.projectId,
        document: { documentId: source.documentId, title: source.title, nodeType: source.nodeType },
        blockId: target.blockId,
        hit: target.hit,
        returnTo: origin.status === 'available' && origin.nodeType && origin.title
          ? { documentId: origin.documentId, projectId: scope.projectId, title: origin.title, nodeType: origin.nodeType }
          : null,
      });
    },
  };
}

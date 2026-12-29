import {
  DocumentCommentThreadsResponseSchema,
  type DocumentCommentCommand,
  type DocumentCommentListRequest,
  type DocumentCommentThreadsResponse,
} from '@app/schemas';

/** 请求没送到或回来的东西对不上合同时也算做不成，界面和业务失败走同一条路。 */
async function request(documentId: string, send: () => Promise<unknown>): Promise<DocumentCommentThreadsResponse> {
  try {
    return DocumentCommentThreadsResponseSchema.parse(await send());
  } catch (error) {
    console.error('[DocumentComments] 评论请求失败', { documentId, error });
    return { success: false, code: 'comment_failed' };
  }
}

/** 后端里一份文档的评论：全部讨论，和对它们的一次操作。执行者固定为用户。 */
export const documentCommentsIpc = {
  list: (documentId: string, anchor?: DocumentCommentListRequest['anchor']) => request(documentId, () => (
    window.electronAPI['document-comments:list']({ documentId, anchor })
  )),
  apply: (documentId: string, command: DocumentCommentCommand) => request(documentId, () => (
    window.electronAPI['document-comments:apply']({ documentId, command })
  )),
};

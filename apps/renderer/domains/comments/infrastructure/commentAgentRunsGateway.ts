import {
  DocumentCommentAgentRunsResponseSchema,
  type DocumentCommentAgentRunsListRequest,
  type DocumentCommentAgentRunsResponse,
  type DocumentCommentAgentRunsStartRequest,
  type DocumentCommentAgentRunsStopRequest,
} from '@app/schemas';
import { createIpcClient } from '@/shared/ipc/createIpcClient';
import { subscribeToWorkspaceMutation } from '@/shared/ipc/workspaceMutationSubscription';

const endpoint = createIpcClient();
const decode = (value: unknown): DocumentCommentAgentRunsResponse => DocumentCommentAgentRunsResponseSchema.parse(value);

/** 三个请求成功时都返回整份文档的最新状态。 */
export const listCommentAgentRuns = endpoint<[DocumentCommentAgentRunsListRequest], DocumentCommentAgentRunsResponse>(
  'document-comments:agent-runs:list', decode,
);
export const startCommentAgentRuns = endpoint<[DocumentCommentAgentRunsStartRequest], DocumentCommentAgentRunsResponse>(
  'document-comments:agent-runs:start', decode,
);
export const stopCommentAgentRuns = endpoint<[DocumentCommentAgentRunsStopRequest], DocumentCommentAgentRunsResponse>(
  'document-comments:agent-runs:stop', decode,
);

/** 处理状态变化与评论变化走同一个事件，只听这一份文档的。 */
export function subscribeCommentAgentRunsChanged(documentId: string, listener: () => void): () => void {
  return subscribeToWorkspaceMutation(event => {
    if (event.type === 'workspace.comments.updated' && event.documentId === documentId) listener();
  });
}

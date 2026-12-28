import type { CommentAgentDirectory } from '../definitions/commentAgents';
import type { DocumentCommentsController } from '../definitions/documentCommentsController';
import { findCommentAgentMention } from '../functions/commentAgentMention';
import { isCommentAgentRunUnderway } from '../functions/commentAgentRuns';
import { readDocumentCommentAgentRuns } from '../registry/openDocumentComments';
import { useCommentDraftStore } from '../store/commentDraftStore';

/**
 * 评论或回复已经写下，正文里有“@名字”就交给它。新评论、回复都从这里走，规则只有这一份。
 *
 * 立即返回，界面从处理状态里看结果。正在处理的讨论里再写一句只是普通回复。
 * `threadId` 对新评论就是它自己的编号。
 */
export function handOverMentionedComment({ controller, agents, threadId, body }: {
  readonly controller: DocumentCommentsController;
  readonly agents: CommentAgentDirectory | undefined;
  readonly threadId: string;
  readonly body: string;
}): void {
  const mention = agents && findCommentAgentMention(body, agents.choices, useCommentDraftStore().readPickedAgent(threadId));
  if (!mention) return;
  const agentRuns = readDocumentCommentAgentRuns(controller);
  if (isCommentAgentRunUnderway(agentRuns.states.get(threadId))) return;
  void agentRuns.start({ threadIds: [threadId], agentId: mention.agentId, model: agents.modelForAgent(mention.agentId), message: null });
}

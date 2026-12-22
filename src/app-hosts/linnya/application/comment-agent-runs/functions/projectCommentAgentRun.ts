import type { ConversationActivity, DocumentCommentAgentRun } from '@app/schemas';
import { classifyRunExecution, type RunExecutionState } from '../../conversation-activity';
import { APPLICATION_EXIT_PAUSE_REASON, APPLICATION_RESTART_PAUSE_REASON, USER_PAUSE_REASON } from '../../run-resumption';
import type { CommentAgentRunRecord } from '../definitions/commentAgentRunStore';

/** 还占着这条讨论：不能再交一次，讨论删掉时要停下来。 */
export function isUnderway(state: RunExecutionState): boolean {
  return state === 'running' || state === 'awaiting_approval' || state === 'awaiting_answer';
}

/** 因为应用退出而停下的：退出前已经暂停的，和没来得及、下次启动才收口的。 */
const APP_QUIT_REASONS: ReadonlySet<string | undefined> = new Set([APPLICATION_EXIT_PAUSE_REASON, APPLICATION_RESTART_PAUSE_REASON]);

/** 一条记录现在显示成什么；回复已经写回的返回 null。 */
export function projectCommentAgentRun(
  { threadId, agentId, conversationId, outcome }: CommentAgentRunRecord,
  activity: ConversationActivity | undefined,
): DocumentCommentAgentRun | null {
  if (outcome === 'replied') return null;
  const run = { threadId, agentId, conversationId };
  if (outcome === 'no_reply') return { ...run, status: 'no_reply' };
  const state = classifyRunExecution(activity);
  switch (state) {
    // 运行完成但回复还没写回，对用户来说仍在处理。
    case 'running':
    case 'completed': return { ...run, status: 'running' };
    case 'awaiting_approval':
    case 'awaiting_answer': return { ...run, status: 'needs_user' };
    case 'failed': return { ...run, status: 'failed', reason: 'run_failed' };
    // 用户在对话里改写了那条消息，原来的运行随历史一起去掉了。
    case 'missing': return { ...run, status: 'stopped' };
    case 'interrupted': {
      if (activity?.run_status === 'cancelled' || activity?.pause?.reason === USER_PAUSE_REASON) return { ...run, status: 'stopped' };
      return { ...run, status: 'failed', reason: APP_QUIT_REASONS.has(activity?.pause?.reason) ? 'app_quit' : 'run_failed' };
    }
  }
}

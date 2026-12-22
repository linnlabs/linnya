import { DOCUMENT_COMMENT_AGENT_RUN_THREAD_LIMIT, type DocumentCommentThread } from '@app/schemas';
import type {
  CommentAgentDirectory,
  CommentAgentRunState,
  CommentAgentRunStates,
  CommentAgentStartFailure,
} from '../definitions/commentAgents';
import type { CommentMessageKey } from '../locales/commentMessages';
import { commentFailureMessageKey, getLastCommentReply } from './commentPresentation';

/** 小地方只分三种：正在处理、需要用户处理、没有得到回复。 */
export type CommentAgentRunTone = 'running' | 'needs_user' | 'unfinished';

type MessageResolver = (key: CommentMessageKey, params?: Readonly<Record<string, string | number>>) => string;

export function resolveCommentAgentRunTone(run: CommentAgentRunState): CommentAgentRunTone {
  if (run.status === 'starting' || run.status === 'running') return 'running';
  return run.status === 'needs_user' ? 'needs_user' : 'unfinished';
}

/** 还占着这条讨论：不能再交一次，回复只当普通回复。 */
export function isCommentAgentRunUnderway(run: CommentAgentRunState | undefined): boolean {
  return run !== undefined && resolveCommentAgentRunTone(run) !== 'unfinished';
}

const START_FAILURE_KEYS = {
  not_saved: 'comments.agent.failure.not_saved',
  agent_unavailable: 'comments.agent.failure.agent_unavailable',
  model_unavailable: 'comments.agent.failure.model_unavailable',
  already_running: 'comments.agent.failure.already_running',
  start_failed: 'comments.agent.failure.start_failed',
} as const satisfies Partial<Record<CommentAgentStartFailure, CommentMessageKey>>;

export function formatCommentAgentFailure(
  reason: CommentAgentStartFailure, agents: Pick<CommentAgentDirectory, 'modelMissingText'>, message: MessageResolver,
): string {
  switch (reason) {
    case 'model_missing': return agents.modelMissingText;
    case 'document_not_found':
    case 'comments_unavailable':
    case 'comment_not_found':
    case 'comment_failed': return message(commentFailureMessageKey(reason));
    default: return message(START_FAILURE_KEYS[reason]);
  }
}

/** 打开的卡片、收起的卡片和小标记的提示都是这一句。 */
export function formatCommentAgentRun(
  run: CommentAgentRunState, agents: CommentAgentDirectory, message: MessageResolver,
): string {
  switch (run.status) {
    case 'starting':
    case 'running': return message('comments.agent.status.running', { name: agents.nameAgent(run.agentId) });
    case 'needs_user': return message('comments.agent.status.needs_user');
    case 'stopped': return message('comments.agent.status.stopped');
    case 'no_reply': return message('comments.agent.status.no_reply');
    case 'failed': return message(run.reason === 'app_quit' ? 'comments.agent.status.app_quit' : 'comments.agent.status.failed');
    case 'not_started': return message('comments.agent.status.not_started', {
      reason: formatCommentAgentFailure(run.reason, agents, message),
    });
  }
}

/** 等着交给 Agent 的：未解决、最后一句是用户说的、不在处理中的，按内容先后，最多一次能交的条数。 */
export function listThreadIdsForAgent(
  threads: readonly DocumentCommentThread[], states: CommentAgentRunStates,
): readonly string[] {
  return threads.filter(thread => (
    thread.resolvedAt === null
    && (getLastCommentReply(thread) ?? thread).author.kind === 'user'
    && !isCommentAgentRunUnderway(states.get(thread.id))
  )).slice(0, DOCUMENT_COMMENT_AGENT_RUN_THREAD_LIMIT).map(thread => thread.id);
}

import {
  DocumentCommentAgentRunsListRequestSchema,
  DocumentCommentAgentRunsStartRequestSchema,
  DocumentCommentAgentRunsStopRequestSchema,
} from '@app/schemas';
import type { CommentAgentRuns } from '../../../application/comment-agent-runs';
import type { BackendRendererRequestRegistryPort } from '../definitions/backendRendererRequest';

export function registerCommentAgentRunRequests(runs: CommentAgentRuns, registry: BackendRendererRequestRegistryPort): void {
  registry.handle('document-comments:agent-runs:list', request =>
    runs.list(DocumentCommentAgentRunsListRequestSchema.parse(request)));
  registry.handle('document-comments:agent-runs:start', request =>
    runs.start(DocumentCommentAgentRunsStartRequestSchema.parse(request)));
  registry.handle('document-comments:agent-runs:stop', request =>
    runs.stop(DocumentCommentAgentRunsStopRequestSchema.parse(request)));
}

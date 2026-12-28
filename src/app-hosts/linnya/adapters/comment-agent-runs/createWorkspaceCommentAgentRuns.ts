import { generateConversationId } from '@linnlabs/linnkit/contracts';
import type { DatabaseService } from 'src/electron-main/services/database';
import { WorkspaceService } from 'src/electron-main/services/workspace/workspace';
import type { WorkspaceMutationPublisher } from 'src/features/workspace/definitions/workspaceMutationPublisher';
import { createWorkspaceCommentsUpdatedEvent } from 'src/features/workspace/functions/createWorkspaceDocumentMutationEvent';
import { readPersistedWorkspaceVfsNode } from 'src/features/workspace/vfs';
import { Logger } from 'src/shared/logger';
import { generateRefId } from 'src/shared/utils/refIdGenerator';
import {
  createCommentAgentRuns,
  type CommentAgentRunPorts,
  type CommentAgentRuns,
} from '../../application/comment-agent-runs';
import { assertProjectExists } from 'src/domains/projects';
import { listRegisteredAgentDefinitions } from '../../agent-registry/agentDefinitionResolver';
import { projectAgentEntries } from '../../application/project-agents/functions/projectAgentEntries';
import { createAgentCommentAuthor, createCommentAuthorFormatter } from '../document-comments/commentAuthors';
import { createWorkspaceDocumentCommentOperations } from '../document-comments/createWorkspaceDocumentCommentOperations';
import { createSqliteCommentAgentRunStore } from '../persistence/comment-agent-runs/createSqliteCommentAgentRunStore';

/** 把工作区、评论和对话的现有能力接给“把评论交给 Agent”；这里不写业务规则。 */
export function createWorkspaceCommentAgentRuns(input: {
  readonly databaseService: Pick<DatabaseService, 'getDb'>;
  readonly publisher: WorkspaceMutationPublisher;
  readonly flow: CommentAgentRunPorts['flow'];
  readonly conversations: CommentAgentRunPorts['conversations'];
  readonly activity: CommentAgentRunPorts['activity'];
  readonly modelAvailable: CommentAgentRunPorts['modelAvailable'];
}): CommentAgentRuns {
  const { databaseService, publisher, flow, conversations, activity, modelAvailable } = input;
  const logger = new Logger('CommentAgentRuns');
  const db = databaseService.getDb();
  const workspace = new WorkspaceService(db);
  return createCommentAgentRuns({
    store: createSqliteCommentAgentRunStore(db),
    readDocument(documentId) {
      const node = workspace.getNode(documentId);
      const vfsNode = readPersistedWorkspaceVfsNode(db, documentId);
      if (!node?.project_id || !vfsNode) return null;
      return {
        projectId: node.project_id,
        name: node.name,
        path: `workspace:${vfsNode.path}`,
        // Markdown 的段落在 Agent 读到的正文里是短编号；其他文档类型的编号就是它自己读写时用的。
        describePart: part => node.type === 'document' ? generateRefId(part) : part,
      };
    },
    comments: createWorkspaceDocumentCommentOperations({ databaseService, publisher }),
    listAgents(projectId) {
      assertProjectExists(db, projectId);
      // 用户主动点名按对话的注册表核对，不扩大插件读取项目成员的范围。
      return projectAgentEntries(listRegisteredAgentDefinitions());
    },
    agentAuthor: createAgentCommentAuthor,
    createAuthorFormatter: createCommentAuthorFormatter,
    modelAvailable,
    flow,
    conversations,
    activity,
    createConversationId: generateConversationId,
    now: Date.now,
    publish(documentId) {
      const node = workspace.getNode(documentId);
      if (node) publisher.publish(createWorkspaceCommentsUpdatedEvent(node));
    },
    logError: (message, error) => logger.error(message, error),
  });
}

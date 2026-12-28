import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type {
  DocumentCommentAuthor,
  DocumentCommentCommand,
  DocumentCommentFailureCode,
  DocumentCommentThread,
  WorkspaceMutationEvent,
} from '@app/schemas';
import { createBackendRendererRequestRegistry } from 'src/app-hosts/linnya/adapters/backend-renderer-requests';
import { registerDocumentCommentRequests } from 'src/app-hosts/linnya/adapters/backend-renderer-requests/orchestration/registerDocumentCommentRequests';
import { createProjectLifecycle } from 'src/domains/projects';
import { DatabaseService } from 'src/electron-main/services/database';
import { WorkspaceService } from 'src/electron-main/services/workspace/workspace';
import { createWorkspaceDocumentCommentOperations } from '../createWorkspaceDocumentCommentOperations';

export const USER: DocumentCommentAuthor = { kind: 'user' };
export const AGENT = { kind: 'agent', agentId: null, name: 'Linnya', conversationId: 'conv-1' } as const satisfies DocumentCommentAuthor;
export const RESEARCHER: DocumentCommentAuthor = { kind: 'agent', agentId: 'research_v1', name: '研究员', conversationId: null };
export const CLI: DocumentCommentAuthor = { kind: 'external', name: 'Codex', conversationId: null };
export const UNNAMED_CLI: DocumentCommentAuthor = { kind: 'external', name: null, conversationId: null };

/** 一个文件数据库加一个项目，两种存放处的用例共用；`reopen` 相当于重启应用。 */
export function createCommentTestHost() {
  const directory = mkdtempSync(join(tmpdir(), 'linnya-comments-'));
  const events: WorkspaceMutationEvent[] = [];
  const publisher = { publish: (event: WorkspaceMutationEvent) => { events.push(event); } };
  const open = () => {
    const opened = new DatabaseService(join(directory, 'workspace.sqlite'));
    opened.initialize();
    return opened;
  };
  let database = open();
  const projectId = createProjectLifecycle(database.getDb()).create({ name: '评论' });
  const operations = () => createWorkspaceDocumentCommentOperations({ databaseService: database, publisher });

  return {
    events,
    projectId,
    databaseService: () => database,
    db: () => database.getDb(),
    workspace: () => new WorkspaceService(database.getDb()),
    operations,
    reopen(): void {
      database.close();
      database = open();
    },
    dispose(): void {
      database.close();
      rmSync(directory, { recursive: true, force: true });
    },
    async list(documentId: string): Promise<readonly DocumentCommentThread[]> {
      const result = await operations().list(documentId);
      if (!result.success) throw new Error(`list failed: ${result.code}`);
      return result.threads;
    },
    async apply(documentId: string, command: DocumentCommentCommand, author: DocumentCommentAuthor = USER): Promise<readonly DocumentCommentThread[]> {
      const result = await operations().apply(documentId, command, author);
      if (!result.success) throw new Error(`apply failed: ${result.code}`);
      return result.threads;
    },
    async failure(documentId: string, command: DocumentCommentCommand, author: DocumentCommentAuthor = USER): Promise<DocumentCommentFailureCode | null> {
      const result = await operations().apply(documentId, command, author);
      return result.success ? null : result.code;
    },
    invokeAsRenderer(channel: 'document-comments:list' | 'document-comments:apply', request: unknown): Promise<unknown> {
      const registry = createBackendRendererRequestRegistry();
      registerDocumentCommentRequests(database, registry, publisher);
      return registry.invoke(channel, [request]);
    },
  };
}

export type CommentTestHost = ReturnType<typeof createCommentTestHost>;

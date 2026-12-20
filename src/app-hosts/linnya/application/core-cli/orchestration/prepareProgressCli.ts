import type Database from 'better-sqlite3';
import type { BackendPluginCliContribution } from '@linnya/plugin-host-contract/backend';
import { readPersistedWorkspaceVfsNode } from 'src/features/workspace/vfs';
import { resolveWorkspaceHistoryDocument } from '../../../adapters/document-history/resolveWorkspaceHistoryDocument';
import { ProjectNotFoundError } from 'src/domains/projects';
import { createSqliteProgressDocumentStore, createSqliteProjectStatusStore } from '../../../adapters/persistence/workbench';
import { readProgressDocumentText } from '../../../adapters/workbench';
import { changeProjectStatus, designateProgressDocument, ProgressDocumentUnavailableError, takeLeadingSection } from '../../workbench';
import { parseProgressCommand, PROGRESS_USAGE, type ProgressCommand } from '../functions/parseProgressCommand';

const ACCESS = { conversationFiles: 'none', externalFiles: 'denied', network: 'denied', guiControl: 'denied', localIpcControl: 'denied' } as const;

/** 读写当前对话所属项目的状态和进展文档指定关系，不碰文档内容。 */
export function prepareProgressCli(db: Database.Database, argv: readonly string[]): ReturnType<BackendPluginCliContribution['prepare']> {
  if (argv.length === 1 && argv[0] === '--help') {
    return { status: 'completed', result: { exitCode: 0, stdout: PROGRESS_USAGE + '\n', stderr: '' } };
  }
  let command: ProgressCommand;
  try {
    command = parseProgressCommand(argv);
  } catch (error) {
    const reason = error instanceof Error ? error.message : '参数无效';
    return { status: 'completed', result: { exitCode: 2, stdout: '', stderr: `${reason}\n${PROGRESS_USAGE}\n` } };
  }
  return {
    status: 'ready',
    plan: {
      access: { ...ACCESS, internalDataAccess: command.kind === 'show' ? 'required' : 'write' },
      async execute({ projectId, conversationId, signal }) {
        signal.throwIfAborted();
        if (!projectId) return { exitCode: 2, stdout: '', stderr: '当前对话没有所属项目。\n' };
        const statuses = createSqliteProjectStatusStore(db);
        // 写状态不依赖正文可读，也不要求已经指定文档。
        if (command.kind === 'status') {
          if (!conversationId) return { exitCode: 2, stdout: '', stderr: '请在项目对话中更新状态。\n' };
          try {
            const status = changeProjectStatus(statuses, {
              projectId, status: command.status, author: { kind: 'agent', conversationId }, at: Date.now(),
            });
            return { exitCode: 0, stdout: `${JSON.stringify({ status })}\n`, stderr: '' };
          } catch (error) {
            if (!(error instanceof ProjectNotFoundError)) throw error;
            return { exitCode: 1, stdout: '', stderr: '当前对话所属项目不存在。\n' };
          }
        }
        const store = createSqliteProgressDocumentStore(db);
        if (command.kind === 'clear') store.clear(projectId);
        if (command.kind === 'set') {
          const target = await resolveWorkspaceHistoryDocument(db, projectId, command.locator);
          try {
            if (!target) throw new ProgressDocumentUnavailableError();
            designateProgressDocument(store, { projectId, documentId: target.id, at: Date.now() });
          } catch (error) {
            if (!(error instanceof ProgressDocumentUnavailableError)) throw error;
            return { exitCode: 1, stdout: '', stderr: `${error.message}\n` };
          }
        }
        const current = store.list(projectId)[0];
        const node = current && readPersistedWorkspaceVfsNode(db, current.documentId);
        // 没指定、文档已删除或已移到别的项目时都是 null。一并回报总览会显示的那一段：
        // Agent 看不到总览，只写规则时它仍会把更新时间或目录写在最前面，用户在总览上就看不到现状。
        const progressDocument = current && node
          ? {
              documentId: current.documentId,
              locator: `workspace:${node.path}`,
              shownOnOverview: takeLeadingSection(readProgressDocumentText(db, current.documentId)),
            }
          : null;
        const status = command.kind === 'show' ? statuses.list(projectId).get(projectId) ?? null : undefined;
        return { exitCode: 0, stdout: `${JSON.stringify({ progressDocument, status })}\n`, stderr: '' };
      },
    },
  };
}

import type Database from 'better-sqlite3';
import type { BackendPluginCliContribution } from '@linnya/plugin-host-contract/backend';
import { readPersistedWorkspaceVfsNode } from 'src/features/workspace/vfs';
import { resolveWorkspaceHistoryDocument } from '../../../adapters/document-history/resolveWorkspaceHistoryDocument';
import { createSqliteProgressDocumentStore } from '../../../adapters/persistence/workbench';
import { designateProgressDocument, ProgressDocumentUnavailableError } from '../../workbench';
import { parseProgressCommand, PROGRESS_USAGE, type ProgressCommand } from '../functions/parseProgressCommand';

const ACCESS = { conversationFiles: 'none', externalFiles: 'denied', network: 'denied', guiControl: 'denied', localIpcControl: 'denied' } as const;

/** 看、指定、取消当前对话所属项目的进展文档。只改指定关系，不碰文档内容。 */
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
      async execute({ projectId, signal }) {
        signal.throwIfAborted();
        if (!projectId) return { exitCode: 2, stdout: '', stderr: '当前对话没有所属项目。\n' };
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
        // 没指定、文档已删除或已移到别的项目时都是 null。
        const progressDocument = current && node
          ? { documentId: current.documentId, locator: `workspace:${node.path}` }
          : null;
        return { exitCode: 0, stdout: `${JSON.stringify({ progressDocument })}\n`, stderr: '' };
      },
    },
  };
}

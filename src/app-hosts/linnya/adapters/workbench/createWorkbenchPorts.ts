import type Database from 'better-sqlite3';
import { readRecentProjectOutputs } from 'src/domains/action-ledger';
import { createMarkdownReadDatabase, MarkdownPendingRevisionReader } from 'src/domains/markdown';
import { createSqliteProgressDocumentStore, createSqliteWorkbenchReader } from '../persistence/workbench';
import { getEnabledProjectWorkItems } from '../../plugin-registry/registeredContributions';
import { mergeWorkItems, type WorkbenchPorts } from '../../application/workbench';
import { readProgressDocumentText } from './readProgressDocumentText';

/** 工作台读取端口的本机实现：事实都从各自的 owner 读，这里只接线。 */
export function createWorkbenchPorts(
  db: Database.Database,
  input: Pick<WorkbenchPorts, 'activity' | 'readMessageTail' | 'listSchedules' | 'decisions' | 'delegations' | 'reportFailure'>,
): WorkbenchPorts {
  const reader = createSqliteWorkbenchReader(db);
  return {
    ...input,
    now: Date.now,
    listProjects: reader.listProjects,
    runs: reader,
    workItems: {
      async read(projectIds) {
        const contributions = getEnabledProjectWorkItems();
        if (contributions.length === 0) return null;
        return mergeWorkItems(await Promise.all(contributions.map(contribution => contribution.read(projectIds))));
      },
    },
    readOutputs: (projectIds, perProject) => readRecentProjectOutputs(db, projectIds, perProject),
    progress: {
      store: createSqliteProgressDocumentStore(db),
      readText: documentId => readProgressDocumentText(db, documentId),
      countPendingRevisions: documentIds =>
        new MarkdownPendingRevisionReader(createMarkdownReadDatabase(db)).getPendingRevisionCounts(documentIds),
    },
  };
}

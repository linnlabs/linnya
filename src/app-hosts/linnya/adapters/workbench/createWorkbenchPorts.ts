import type Database from 'better-sqlite3';
import { countRecentProjectOutputs, readRecentProjectOutputs, readRunOutputEntries } from 'src/domains/action-ledger';
import { createMarkdownReadDatabase, MarkdownPendingRevisionReader } from 'src/domains/markdown';
import { createSqliteProgressDocumentStore, createSqliteProjectStatusStore, createSqliteWorkbenchReader } from '../persistence/workbench';
import { SQLiteRunRegistryStore } from '../persistence/run-registry';
import { getEnabledProjectWorkItems } from '../../plugin-registry/registeredContributions';
import type { WorkbenchPorts } from '../../application/workbench';
import { readProgressDocumentText } from './readProgressDocumentText';

/** 总览端口的本机实现：读写都交给各自的 owner，这里只接线。 */
export function createWorkbenchPorts(
  db: Database.Database,
  input: Pick<WorkbenchPorts, 'activity' | 'respond' | 'readMessageTail' | 'listSchedules' | 'decisions' | 'delegations' | 'reportFailure'>,
): WorkbenchPorts {
  const reader = createSqliteWorkbenchReader(db);
  const registry = new SQLiteRunRegistryStore(db);
  return {
    ...input,
    now: Date.now,
    listProjects: reader.listProjects,
    runs: reader,
    loadRun: runId => registry.loadRecord(runId),
    workItems: getEnabledProjectWorkItems,
    countOutputs: (projectIds, since) => countRecentProjectOutputs(db, projectIds, since),
    readOutputs: (projectIds, perProject) => readRecentProjectOutputs(db, projectIds, perProject),
    readRunOutputs: rootRunIds => readRunOutputEntries(db, rootRunIds),
    statuses: createSqliteProjectStatusStore(db),
    progress: {
      store: createSqliteProgressDocumentStore(db),
      readText: documentId => readProgressDocumentText(db, documentId),
      countPendingRevisions: documentIds =>
        new MarkdownPendingRevisionReader(createMarkdownReadDatabase(db)).getPendingRevisionCounts(documentIds),
    },
  };
}

import type Database from 'better-sqlite3';
import { countRecentProjectOutputs, readRecentProjectOutputs, readRunOutputEntries, readWindowOutputEntries } from 'src/domains/action-ledger';
import { createProjectLifecycle } from 'src/domains/projects';
import { createMarkdownReadDatabase, MarkdownPendingRevisionReader } from 'src/domains/markdown';
import { createSqliteProgressDocumentStore, createSqliteProjectStatusStore, createSqliteWorkbenchReader } from '../persistence/workbench';
import { createSqliteInbox } from '../persistence/inbox/sqliteInbox';
import { readInteractionReplies } from '../persistence/event-store';
import { readUserDecisionAnswers } from '../persistence/conversation-decisions';
import { SQLiteRunRegistryStore } from '../persistence/run-registry';
import { listInactiveWorkItemFormats } from '../../plugin-registry/formatOwnershipCatalog';
import { getEnabledProjectWorkItems } from '../../plugin-registry/registeredContributions';
import type { WorkbenchPorts } from '../../application/workbench';
import { readProgressDocumentText } from './readProgressDocumentText';

/** 总览端口的本机实现：读写都交给各自的 owner，这里只接线。 */
export function createWorkbenchPorts(
  db: Database.Database,
  input: Pick<WorkbenchPorts, 'activity' | 'respond' | 'readMessageTail' | 'listSchedules' | 'decisions' | 'delegations' | 'reportFailure'>,
): WorkbenchPorts {
  const reader = createSqliteWorkbenchReader(db);
  const projects = createProjectLifecycle(db);
  const registry = new SQLiteRunRegistryStore(db);
  return {
    ...input,
    now: Date.now,
    pendingInboxCount: createSqliteInbox(db).pendingTotal,
    listProjects: reader.listProjects,
    listProjectIds: () => projects.list().map(project => project.id),
    runs: reader,
    readInteractionReplies: (before, limit) => readInteractionReplies(db, before, limit),
    readDecisionAnswers: (before, limit) => readUserDecisionAnswers(db, before, limit),
    loadRun: runId => registry.loadRecord(runId),
    workItems: getEnabledProjectWorkItems,
    inactiveTaskPlugins: () => new Map(listInactiveWorkItemFormats().flatMap(({ nodeType, pluginName, installed }) =>
      reader.listProjectIdsWithDocuments(nodeType).map(projectId => [projectId, { name: pluginName, installed }] as const))),
    countOutputs: (projectIds, since) => countRecentProjectOutputs(db, projectIds, since),
    readOutputs: (projectIds, perProject) => readRecentProjectOutputs(db, projectIds, perProject),
    readRunOutputs: rootRunIds => readRunOutputEntries(db, rootRunIds),
    readWindowOutputs: (projectIds, { from, to }) => readWindowOutputEntries(db, projectIds, from, to),
    statuses: createSqliteProjectStatusStore(db),
    progress: {
      store: createSqliteProgressDocumentStore(db),
      readText: documentId => readProgressDocumentText(db, documentId),
      countPendingRevisions: documentIds =>
        new MarkdownPendingRevisionReader(createMarkdownReadDatabase(db)).getPendingRevisionCounts(documentIds),
    },
  };
}

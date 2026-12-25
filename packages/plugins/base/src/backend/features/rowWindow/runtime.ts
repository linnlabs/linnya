import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import { openBaseRecords, type OpenBaseRecords } from '../../adapters/baseHost';
import { readLayoutWithSources } from '../ingest/locks';
import { requireBaseProject } from '../baseDocument/content';
import { createRecordWindowSource } from './source';
import type { SemanticRecordPort } from '@plugin/backend/semanticRecords';

export function createBaseRows(open: OpenBaseRecords = openBaseRecords) {
  return (
    db: PluginSqliteDatabasePort,
    projectId: string,
    projectTasks = false,
    event?: unknown,
    bindRecords?: (records: SemanticRecordPort) => SemanticRecordPort
  ) => {
    const opened = open({ db, projectId });
    const access = bindRecords ? { ...opened, records: bindRecords(opened.records) } : opened;
    const layoutFor = (id: string) => {
      requireBaseProject(db, id, projectId);
      return readLayoutWithSources(db, id);
    };
    return {
      db,
      projectId,
      projectTasks,
      access,
      source: createRecordWindowSource(db, projectId, access, layoutFor, projectTasks, event),
      layoutFor,
    };
  };
}
export type BaseRowsFor = ReturnType<typeof createBaseRows>;

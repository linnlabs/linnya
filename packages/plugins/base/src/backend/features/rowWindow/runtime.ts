import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import { openBaseRecords, type OpenBaseRecords } from '../../adapters/baseHost';
import { readLayout, requireBaseProject } from '../baseDocument/content';
import { createRecordWindowSource } from './source';

export function createBaseRows(open: OpenBaseRecords = openBaseRecords) {
  return (
    db: PluginSqliteDatabasePort,
    projectId: string,
    projectTasks = false,
    event?: unknown
  ) => {
    const access = open({ db, projectId });
    const layoutFor = (id: string) => {
      requireBaseProject(db, id, projectId);
      return readLayout(db, id);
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

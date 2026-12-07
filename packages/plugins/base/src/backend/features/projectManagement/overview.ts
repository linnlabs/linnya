import type { SemanticRecordPort } from '@plugin/backend/semanticRecords';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import type { ManagementPage } from '../../../shared/features/projectManagement/messages';
import { readManagementWindow, readManagementTables } from './taskWindow';

/** 已安装的概览组件仍读取整页；新入口共享相同投影和排序。 */
export function projectManagement(
  db: PluginSqliteDatabasePort,
  project: string,
  records: SemanticRecordPort
): ManagementPage {
  return db
    .transaction(() => ({
      tasks: readManagementWindow(db, project, records, 'all', 0, Infinity).rows,
      tables: readManagementTables(db, project, records),
    }))
    .deferred();
}

import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import type { BaseLayout } from '../baseDocument/layout';
import { readRoles } from '../columnManagement/roles';
import {
  resolveTaskBindings,
  TaskFailure,
  type TaskBindings,
} from './functions/resolveTaskBindings';
export function taskBindings(
  db: PluginSqliteDatabasePort,
  project: string,
  table: string,
  layout: BaseLayout
): TaskBindings | null {
  const response = readRoles(db, project, { containerId: table });
  if (!response.ok) {
    if (response.code === 'invalid_tag') return null;
    throw new TaskFailure(response.code, response.message);
  }
  return resolveTaskBindings(response.result, layout.columns);
}

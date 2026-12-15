import { resolveTaskBindings } from '../tasks/functions/resolveTaskBindings';
import { documentLayout } from '../../../shared/features/baseDocument/layout';
import { createSemanticFieldPort } from '@plugin/backend/semanticFields';
import type { BackendPluginDocumentChangeRecorder } from '@plugin/backend/documentChange';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import type {
  BaseColumnOperations,
  BaseRoleTarget,
} from '../../../shared/definitions/columnOperations';
import { basePluginMeta } from '../../../shared/manifest/basePlugin';
import { readLayout, readStoredContent, requireBaseProject } from '../baseDocument/content';
import { commitLayout } from '../baseDocument/editLayout';
import { columnReceipt } from './receipt';
import { tableTag } from './tableTag';
import { ColumnFailure } from './typePreview';
import { createSemanticRecordPort } from '@plugin/backend/semanticRecords';
import { countStrandedTasks } from '../tasks/strandedTasks';

function roleScope(db: PluginSqliteDatabasePort, project: string, target: BaseRoleTarget) {
  requireBaseProject(db, target.containerId, project);
  const layout = documentLayout(readStoredContent(db, target.containerId));
  return { fields: createSemanticFieldPort(db, project, tableTag(db, layout, target.tagId)) };
}
export function readRoles(db: PluginSqliteDatabasePort, project: string, target: BaseRoleTarget) {
  return columnReceipt(() => roleScope(db, project, target).fields.bindings(basePluginMeta.id));
}
export function setRoles(
  db: PluginSqliteDatabasePort,
  project: string,
  request: Parameters<BaseColumnOperations['setRoles']>[0],
  recordChange?: BackendPluginDocumentChangeRecorder
) {
  return columnReceipt(() => {
    const saved = commitLayout(
      db,
      project,
      request.containerId,
      request.expectedLayoutRevision,
      layout => {
        const scope = roleScope(db, project, request);
        const active = readLayout(db, request.containerId);
        const before = scope.fields.bindings(basePluginMeta.id);
        const roles = { ...before };
        for (const [role, id] of Object.entries(request.roles)) {
          if (id === null) delete roles[role];
          else {
            if (!active.columns.some(c => c.columnId === id))
              throw new ColumnFailure('field_not_available', '角色须指向本表的活动列。');
            roles[role] = id;
          }
        }
        // 合同按命名空间整体替换。保留调用方未触及的角色，包括其他版本登记的角色。
        const changed = Object.keys(request.roles).some(role => before[role] !== roles[role]);
        if (!changed) return { layout, result: { roles }, changed };
        const bindings = resolveTaskBindings(roles, active.columns);
        scope.fields.setBindings(basePluginMeta.id, roles);
        // 改绑只提示已有的异常行，不阻止：这些行怎么处理由人决定。
        const stranded =
          bindings &&
          countStrandedTasks(db, createSemanticRecordPort(db, project), request.containerId, bindings);
        return { layout, result: { roles, ...(stranded ? { strandedTasks: stranded } : {}) }, changed };
      },
      recordChange
    );
    return { ...saved.result, revision: saved.layout.revision };
  });
}

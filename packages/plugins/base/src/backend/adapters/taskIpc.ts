import { handoffCaller } from '../features/tasks/gridProjection';
import { readBackendPluginRendererContext } from '@plugin/backend/pluginIpcRuntime';
import { assertPluginRuntimeEnabled } from '@plugin/backend/pluginRuntime';
import { basePluginMeta } from '../../shared/manifest/basePlugin';
import { taskMessage } from '../../shared/features/tasks/messages';
import { readTaskNotes } from '../features/tasks/noteHistory';
import { actOnTask } from '../features/tasks/actions';
import { TaskFailure } from '../features/tasks/functions/resolveTaskBindings';
import { queryTasks } from '../features/tasks/query';
import { requireBaseProject } from '../features/baseDocument/content';
import type { BaseRowsFor } from '../features/rowWindow/runtime';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
export function handleTaskRequest(
  db: PluginSqliteDatabasePort,
  rowsFor: BaseRowsFor,
  event: unknown,
  payload: unknown
) {
  const context = readBackendPluginRendererContext(event);
  if (!context)
    return {
      ok: false,
      code: 'user_interface_required',
      message: '此入口需要宿主确认的界面会话。',
    };
  context.signal.throwIfAborted();
  assertPluginRuntimeEnabled({
    pluginId: basePluginMeta.id,
    pluginName: basePluginMeta.name,
    action: '读取或审核任务',
  });
  const request = taskMessage.parse(payload);
  const project =
    request.action === 'waiting' ? request.projectId : requireBaseProject(db, request.table);
  const access = rowsFor(db, project).access;
  try {
    if (request.action === 'notes')
      return {
        ok: true,
        result: readTaskNotes(db, project, access.records, request.table, request.rowId, 'ui'),
      };
    const result =
      request.action === 'waiting'
        ? queryTasks(db, project, access.records, 'waiting', { kind: 'user' })
        : actOnTask(
            db,
            project,
            access,
            request.table,
            handoffCaller(access.records),
            {
              ...request,
              note:
                ('note' in request && request.note) ||
                (request.action === 'reclaim'
                  ? '用户已将任务移回待办。'
                  : request.action === 'cancel'
                    ? '用户已取消任务。'
                    : ''),
            },
            event
          );
    return { ok: true, result };
  } catch (error) {
    if (error instanceof TaskFailure)
      return { ok: false, code: error.code, message: error.message };
    throw error;
  }
}

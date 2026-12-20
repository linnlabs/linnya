import type { ProjectWorkItemReview, ProjectWorkItemReviewResult } from '@plugin/backend/pluginContribution';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import { readWorkspaceDocumentIdentity } from '@plugin/backend/workspaceDocumentProjection';
import { baseFileType } from '../../../shared/manifest/basePlugin';
import type { OpenBaseRecords } from '../../adapters/baseHost';
import { BaseTableUnavailable } from '../baseDocument/content';
import { actOnTask } from '../tasks/actions';
import { TaskFailure } from '../tasks/functions/resolveTaskBindings';

export function reviewWorkItem(
  db: PluginSqliteDatabasePort, open: OpenBaseRecords, input: ProjectWorkItemReview
): ProjectWorkItemReviewResult {
  const { projectId, documentId, recordId, revision, requestId, action } = input;
  try {
    // 必须先让原审核事务识别重试。提前检查行版本会把刚成功的同一次请求误判为过期。
    actOnTask(db, projectId, open({ db, projectId }), documentId, { kind: 'user' }, {
      rowId: recordId, revision, key: requestId, action, note: input.action === 'return' ? input.note : '',
    });
    return { kind: 'done' };
  } catch (error) {
    if (error instanceof BaseTableUnavailable) {
      // 表进了回收站或移到别的项目，仍归本插件，用户看到的是“任务已变动”；只有别家的文档才让宿主去问下一个插件。
      const own = readWorkspaceDocumentIdentity(db, documentId)?.nodeType === baseFileType.nodeType;
      return { kind: own ? 'changed' : 'not_found' };
    }
    if (error instanceof TaskFailure && [
      'record_unavailable', 'revision_conflict', 'not_in_review', 'already_claimed',
      'not_task_table', 'missing_status_option', 'idempotency_conflict',
    ].includes(error.code)) return { kind: 'changed' };
    throw error;
  }
}

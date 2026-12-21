import type { NotificationType } from '@linnya/renderer-ui';
import type { BatchExportResult } from '../features/import-export/services/batchExportService';
import type { WorkspaceMessageResolver } from '../definitions/workspaceMessages';

/** 结果提示里每类最多列出的失败名称数，其余用省略号表示。 */
const MAX_LISTED_FAILURES = 5;

export interface BatchExportResultNotice {
  readonly message: string;
  readonly type: NotificationType;
}

function formatFailedNames(
  names: readonly string[],
  workspaceMessage: WorkspaceMessageResolver,
): string {
  const listed = names.slice(0, MAX_LISTED_FAILURES);
  return listed.join(workspaceMessage('workspace.sidebar.fileTree.batchExportNameSeparator'))
    + (names.length > listed.length ? '…' : '');
}

/** 把批量导出结果写成一条提示：导出几篇、哪些文档或文件夹失败、几份插件文档不在范围内。 */
export function describeBatchExportResult(
  result: Extract<BatchExportResult, { success: true }>,
  workspaceMessage: WorkspaceMessageResolver,
): BatchExportResultNotice {
  const parts: string[] = [];
  const failedDocumentCount = result.failedDocumentNames.length;
  const failedFolderCount = result.failedFolderNames.length;
  const hasFailures = failedDocumentCount > 0 || failedFolderCount > 0;

  if (!hasFailures) {
    parts.push(workspaceMessage('workspace.sidebar.fileTree.batchExportComplete', { count: result.exportedCount }));
  } else if (failedDocumentCount > 0) {
    parts.push(workspaceMessage('workspace.sidebar.fileTree.batchExportPartial', {
      count: result.exportedCount,
      failedCount: failedDocumentCount,
      names: formatFailedNames(result.failedDocumentNames, workspaceMessage),
    }));
  }
  if (failedFolderCount > 0) {
    // 混合失败时前一段已说明篇数。只有目录失败且未导出任何文件时也只列缺项。
    const includeExportCount = !failedDocumentCount && result.exportedCount > 0;
    const key = includeExportCount
      ? 'workspace.sidebar.fileTree.batchExportPartialFolders'
      : 'workspace.sidebar.fileTree.batchExportFoldersFailed';
    parts.push(workspaceMessage(key, {
      ...(includeExportCount ? { count: result.exportedCount } : {}),
      failedCount: failedFolderCount,
      names: formatFailedNames(result.failedFolderNames, workspaceMessage),
    }));
  }

  if (result.skippedPluginDocumentCount > 0) {
    parts.push(workspaceMessage('workspace.sidebar.fileTree.batchExportPluginDocumentsSkipped', {
      count: result.skippedPluginDocumentCount,
    }));
  }
  return hasFailures
    ? { message: parts.join(' '), type: 'warning' }
    : { message: parts.join(' '), type: 'success' };
}

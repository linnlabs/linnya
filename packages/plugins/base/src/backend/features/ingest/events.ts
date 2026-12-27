import { Logger, publishWorkspaceDocumentUpdated } from '@plugin/backend/workspaceRuntime';
import { baseFileType } from '../../../shared/manifest/basePlugin';

/**
 * 规则、列锁和批次回执不在文档正文里，布局版本不会变，也没有记录变更通知。
 * 写事务提交、写锁释放后由这里通知已打开的表格重读；通知失败不影响已提交的结果。
 */
export function publishIngestChanged(projectId: string, tableId: string): void {
  try {
    publishWorkspaceDocumentUpdated({
      projectId,
      documentId: tableId,
      nodeType: baseFileType.nodeType,
      mutationKind: 'incremental',
    });
  } catch (error) {
    new Logger('BaseIngest').error('数据接入已提交，文档更新通知失败', {
      documentId: tableId,
      error: String(error),
    });
  }
}

import { hideWorkspaceNotification, showWorkspaceNotification } from '@plugin/renderer/workspaceRuntime';

/** 勾选、评分、图片和文件链接直接写入；用行列身份而非虚拟窗口中的行号，重排后仍撤回原格的失败。 */
export function reportDirectCellWrite(containerId: string, rowId: string, columnId: string, error: string | null) {
  const recoveryKey = `base:cell:${JSON.stringify([containerId, rowId, columnId])}`;
  if (error) showWorkspaceNotification(error, 'error', { recoveryKey });
  else hideWorkspaceNotification(recoveryKey);
}

import type { ProjectLocalFolderView } from '@app/schemas';
import { pickLocalFolder } from '@/shared/ipc/localFolderPicker';
import { projectGateway } from '@/shared/ipc/projectGateway';
import { WorkspaceOperationError } from '../../../definitions/workspaceOperationError';

/**
 * 打开系统窗口选文件夹，再由 Backend 核对位置并给出真实路径。
 * 取消返回 null；选了不能用的位置抛出 WorkspaceOperationError，里面有给用户看的原因。
 */
export async function chooseProjectLocalFolder(title: string, current?: string): Promise<ProjectLocalFolderView | null> {
  const picked = await pickLocalFolder(title, current);
  if (picked.status === 'canceled') return null;
  if (picked.status === 'unavailable') throw new Error('Local folder picker is unavailable');
  const checked = await projectGateway.checkLocalFolder(picked.path);
  if (!checked.success) throw new WorkspaceOperationError(checked);
  return checked.data;
}

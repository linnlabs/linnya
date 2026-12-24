import type { ProjectLocalFolderView } from '@app/schemas';
import { projectGateway } from '@/shared/ipc/projectGateway';

/** 没有登记返回 null；读取失败返回 undefined，界面留空，不能说成“没有文件夹”。 */
export async function loadProjectLocalFolder(projectId: string): Promise<ProjectLocalFolderView | null | undefined> {
  try {
    const result = await projectGateway.readLocalFolder(projectId);
    if (result.success) return result.data;
    console.error('[ProjectLocalFolder] 读取本地文件夹失败:', result.error);
  } catch (error) {
    console.error('[ProjectLocalFolder] 读取本地文件夹失败:', error);
  }
  return undefined;
}

import { createWorkspaceDocument } from '@plugin/renderer/workspaceRuntime';
import { baseFileType } from '../../../shared/manifest/basePlugin';
import { projectTableFileName } from './projectTableFileName';

/** 从概览创建与文件树相同的文档，让专属标签、标题字段和初始视图一起建立。 */
export function createProjectTable(projectId: string, name: string) {
  const filename = projectTableFileName(name);
  if (!filename) throw new Error('请输入表名。');
  return createWorkspaceDocument({
    projectId,
    type: baseFileType.nodeType,
    name: filename,
    nameConflict: 'reject',
  });
}

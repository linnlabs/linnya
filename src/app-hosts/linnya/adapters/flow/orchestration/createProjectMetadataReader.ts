import {
  ProjectNotFoundError,
  type ProjectLifecyclePort,
  type ProjectLocalFolders,
} from 'src/domains/projects';
import type { ProjectMetadataReader } from '../definitions/projectMetadataReader';

/**
 * 项目信息只从数据库读。对话界面之外的入口（定时任务、命令行、外部 Agent）只带项目编号，
 * 靠请求自带名称和描述时，这些运行的 Agent 看不到自己在哪个项目里工作。
 */
export function createProjectMetadataReader(
  projects: Pick<ProjectLifecyclePort, 'get'>,
  localFolders: Pick<ProjectLocalFolders, 'read'>
): ProjectMetadataReader {
  return async projectId => {
    try {
      const project = projects.get(projectId);
      const folder = await localFolders.read(projectId);
      return {
        id: project.id,
        name: project.name,
        description: project.description ?? undefined,
        ...(folder ? { localFolder: { path: folder.path, available: folder.available } } : {}),
      };
    } catch (error) {
      if (error instanceof ProjectNotFoundError) return undefined;
      throw error;
    }
  };
}

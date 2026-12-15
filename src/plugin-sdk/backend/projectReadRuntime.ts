import { getAppDataPath } from 'src/shared/utils/pathManager';
import type { ProjectImageQuery, ProjectImageThumbnailRef } from '@linnya/plugin-host-contract/backend/projectReadRuntime';
import { listProjectImages as listImages, readProjectImageThumbnail as readThumbnail, listProjectAssetOriginalNames as readNames } from 'src/app-hosts/linnya/application/document-assets/projectReads';
import { readProjectAgents } from 'src/app-hosts/linnya/application/project-agents';
import type { PluginProjectReadPort, ProjectAgentEntry } from '@linnya/plugin-host-contract/backend/projectReadRuntime';
import { createProjectLifecycle, ProjectNotFoundError } from 'src/domains/projects';
import { getDatabaseService } from 'src/electron-main/services/database';

/** 只公开现有项目 owner 的摘要读取，插件不能查询 projects 表或取得其写端口。 */
export function getPluginProjectReadPort(): PluginProjectReadPort {
  const projects = createProjectLifecycle(getDatabaseService().getDb());
  return {
    list: () => projects.list().map(project => ({
      id: project.id,
      name: project.name,
      description: project.description ?? undefined,
      icon: project.icon ?? undefined,
    })),
    get(projectId) {
      try {
        const project = projects.get(projectId);
        return {
          id: project.id,
          name: project.name,
          description: project.description ?? undefined,
          icon: project.icon ?? undefined,
        };
      } catch (error) {
        if (error instanceof ProjectNotFoundError) return undefined;
        throw error;
      }
    },
  };
}

export type { PluginProjectReadPort, ProjectAgentEntry } from '@linnya/plugin-host-contract/backend/projectReadRuntime';

export function listProjectAgents(projectId: string): readonly ProjectAgentEntry[] {
  return readProjectAgents(getDatabaseService().getDb(), projectId);
}

export function listProjectAssetOriginalNames(projectId: string, assetIds: readonly string[]) {
  return readNames(getDatabaseService().getDb(),projectId,assetIds);
}

export function listProjectImages(projectId: string, query?: ProjectImageQuery) {
  return listImages(getDatabaseService().getDb(), projectId, query);
}
export function readProjectImageThumbnail(ref: ProjectImageThumbnailRef) {
  return readThumbnail(getDatabaseService().getDb(), getAppDataPath(), ref);
}

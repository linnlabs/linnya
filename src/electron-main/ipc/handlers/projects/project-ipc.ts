import { errorToString } from '@linnya/foundation';
import { createTemplateProjects } from '@linnya/plugin-host-contract/backend/project-templates/orchestration/createTemplateProjects';
import {
  ProjectCreationRequestSchema,
  ProjectIdentityInputSchema,
  ProjectLocalFolderCheckInputSchema,
  ProjectUpdateRequestSchema,
} from '@app/schemas';
import type { ProjectLifecyclePort, ProjectLocalFolders } from 'src/domains/projects';
import type { ProjectDeletionUseCasePort } from 'src/app-hosts/linnya/application/project-deletion';
import { Logger } from 'src/shared/logger';
import type { BackendRendererIpcStyleRegistrarPort } from 'src/app-hosts/linnya/adapters/backend-renderer-requests';
import { createWorkspaceOperationFailure } from '../workspace/workspace-operation-failure';

const logger = new Logger('ProjectIPC');

/** 项目生命周期的 Desktop 适配；Backend 组合根注入当前数据工作区的项目能力。 */
export function registerProjectHandlers(
  projects: () => ProjectLifecyclePort,
  localFolders: () => ProjectLocalFolders,
  ipc: BackendRendererIpcStyleRegistrarPort,
  deletion: ProjectDeletionUseCasePort,
  availableTemplates: Parameters<typeof createTemplateProjects>[1],
  onLocalFolderChanged?: (projectId: string) => Promise<void> | undefined,
): void {
  const creation = createTemplateProjects(input => projects().create(input), availableTemplates);
  ipc.handle('workspace:list-project-templates', () => {
    try { return { success: true, data: creation.list() }; }
    catch (error) { return { success: false, error: errorToString(error) }; }
  });
  ipc.handle('workspace:create-project', async (_event, input: unknown) => {
    try {
      const { localFolder, ...request } = ProjectCreationRequestSchema.parse(input);
      // 先核对文件夹再建项目：文件夹不能用时什么都不留下，用户换一个再提交即可。
      const folder = localFolder === undefined ? undefined : await localFolders().admit(localFolder);
      const created = await creation.create(request);
      if (folder) localFolders().save(created.projectId, folder.path);
      return { success: true, data: created };
    } catch (error: unknown) {
      logger.error('[workspace:create-project] Failed', error);
      return createWorkspaceOperationFailure(error, 'workspace.project.operation.createFailed');
    }
  });
  ipc.handle('workspace:ensure-default-project', async () => {
    try {
      return { success: true, data: { projectId: projects().ensureDefault() } };
    } catch (error: unknown) {
      logger.error('[workspace:ensure-default-project] Failed', error);
      return createWorkspaceOperationFailure(error, 'workspace.project.operation.createFailed');
    }
  });
  ipc.handle('workspace:list-projects', async () => {
    try {
      return { success: true, data: { projects: projects().list() } };
    } catch (error: unknown) {
      logger.error('[workspace:list-projects] Failed', error);
      return createWorkspaceOperationFailure(error, 'workspace.project.operation.updateFailed');
    }
  });
  ipc.handle('workspace:update-project', async (_event, input: unknown) => {
    try {
      const { projectId, localFolder, ...updates } = ProjectUpdateRequestSchema.parse(input);
      const folder = typeof localFolder === 'string' ? (await localFolders().admit(localFolder)).path : localFolder;
      projects().update(projectId, updates);
      if (folder !== undefined) {
        localFolders().save(projectId, folder);
        // 项目已保存。目录观察由调度器串行重验，不能把观察失败误报成项目保存失败。
        await onLocalFolderChanged?.(projectId)?.catch(error => {
          logger.warn('[workspace:update-project] Failed to refresh scheduled folder watches', { projectId, error });
        });
      }
      return { success: true };
    } catch (error: unknown) {
      logger.error('[workspace:update-project] Failed', error);
      return createWorkspaceOperationFailure(error, 'workspace.project.operation.updateFailed');
    }
  });
  ipc.handle('workspace:read-project-local-folder', async (_event, input: unknown) => {
    try {
      const { projectId } = ProjectIdentityInputSchema.parse(input);
      return { success: true, data: await localFolders().read(projectId) ?? null };
    } catch (error: unknown) {
      logger.error('[workspace:read-project-local-folder] Failed', error);
      return createWorkspaceOperationFailure(error, 'workspace.project.operation.localFolderUnreadable');
    }
  });
  ipc.handle('workspace:check-project-local-folder', async (_event, input: unknown) => {
    try {
      return { success: true, data: await localFolders().admit(ProjectLocalFolderCheckInputSchema.parse(input).path) };
    } catch (error: unknown) {
      logger.error('[workspace:check-project-local-folder] Failed', error);
      return createWorkspaceOperationFailure(error, 'workspace.project.operation.localFolderUnreadable');
    }
  });
  ipc.handle('workspace:delete-project', async (_event, input: unknown) => {
    try {
      await deletion.requestDeletion(ProjectIdentityInputSchema.parse(input).projectId);
      return { success: true };
    } catch (error: unknown) {
      logger.error('[workspace:delete-project] Failed', error);
      return createWorkspaceOperationFailure(error, 'workspace.project.operation.deleteFailed');
    }
  });
}

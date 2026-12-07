import { errorToString } from '@linnya/foundation';
import { createTemplateProjects } from '@linnya/plugin-host-contract/backend/project-templates/orchestration/createTemplateProjects';
import {
  ProjectCreationRequestSchema,
  ProjectIdentityInputSchema,
  ProjectUpdateRequestSchema,
} from '@app/schemas';
import type { ProjectLifecyclePort } from 'src/domains/projects';
import type { ProjectDeletionUseCasePort } from 'src/app-hosts/linnya/application/project-deletion';
import { Logger } from 'src/shared/logger';
import type { BackendRendererIpcStyleRegistrarPort } from 'src/app-hosts/linnya/adapters/backend-renderer-requests';
import { createWorkspaceOperationFailure } from '../workspace/workspace-operation-failure';

const logger = new Logger('ProjectIPC');

/** 项目生命周期的 Desktop 适配；Backend 组合根注入当前数据工作区的项目能力。 */
export function registerProjectHandlers(
  projects: () => ProjectLifecyclePort,
  ipc: BackendRendererIpcStyleRegistrarPort,
  deletion: ProjectDeletionUseCasePort,
  availableTemplates: Parameters<typeof createTemplateProjects>[1],
): void {
  const creation = createTemplateProjects(input => projects().create(input), availableTemplates);
  ipc.handle('workspace:list-project-templates', () => {
    try { return { success: true, data: creation.list() }; }
    catch (error) { return { success: false, error: errorToString(error) }; }
  });
  ipc.handle('workspace:create-project', async (_event, input: unknown) => {
    try {
      return {
        success: true,
        data: await creation.create(ProjectCreationRequestSchema.parse(input)),
      };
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
      const { projectId, ...updates } = ProjectUpdateRequestSchema.parse(input);
      projects().update(projectId, updates);
      return { success: true };
    } catch (error: unknown) {
      logger.error('[workspace:update-project] Failed', error);
      return createWorkspaceOperationFailure(error, 'workspace.project.operation.updateFailed');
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

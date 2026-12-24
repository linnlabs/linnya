import {
  ProjectCreatedResponseSchema,
  ProjectTemplateListResponseSchema,
  ProjectListResponseSchema,
  ProjectLocalFolderResponseSchema,
  ProjectMutationResponseSchema,
  type ProjectCreationRequest,
  type ProjectUpdateRequest,
} from '@app/schemas';

/** workspace:* 是现有 IPC 地址。业务入口按 Project 命名，不通过通用 Workspace 网关解释项目。 */
async function invoke(channel: string, input?: unknown): Promise<unknown> {
  if (!window.electronAPI) throw new Error('Project IPC is unavailable');
  return window.electronAPI.invoke(channel, input);
}

export const projectGateway = {
  async create(input: ProjectCreationRequest) {
    return ProjectCreatedResponseSchema.parse(await invoke('workspace:create-project', input));
  },
  async ensureDefault() {
    return ProjectCreatedResponseSchema.parse(await invoke('workspace:ensure-default-project'));
  },
  async listTemplates() {
    return ProjectTemplateListResponseSchema.parse(await invoke('workspace:list-project-templates'));
  },
  async list() {
    return ProjectListResponseSchema.parse(await invoke('workspace:list-projects'));
  },
  async update(input: ProjectUpdateRequest) {
    return ProjectMutationResponseSchema.parse(await invoke('workspace:update-project', input));
  },
  /** 没有登记文件夹时 data 为 null；`available` 为 false 表示现在找不到。 */
  async readLocalFolder(projectId: string) {
    return ProjectLocalFolderResponseSchema.parse(await invoke('workspace:read-project-local-folder', { projectId }));
  },
  /** 核对用户在系统窗口里选的文件夹，返回要登记的真实路径。 */
  async checkLocalFolder(path: string) {
    return ProjectLocalFolderResponseSchema.parse(await invoke('workspace:check-project-local-folder', { path }));
  },
  async delete(projectId: string) {
    return ProjectMutationResponseSchema.parse(
      await invoke('workspace:delete-project', { projectId })
    );
  },
};

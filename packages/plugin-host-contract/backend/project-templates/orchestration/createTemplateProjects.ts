import type { ProjectCreateInput, ProjectCreationRequest, ProjectCreationResult } from '@app/schemas';
import type { ProjectTemplateContribution } from '../../pluginContribution';

export interface RegisteredProjectTemplate {
  pluginId: string;
  template: ProjectTemplateContribution;
}

export function createTemplateProjects(create: (input: ProjectCreateInput) => string, available: () => readonly RegisteredProjectTemplate[]) {
  return {
    list() {
      return available().map(({ pluginId, template: { id, nameKey, descriptionKey, icon } }) =>
        ({ pluginId, id, nameKey, descriptionKey, ...(icon === undefined ? {} : { icon }) }));
    },
    async create({ template, ...input }: ProjectCreationRequest): Promise<ProjectCreationResult> {
      // 项目与插件初始化各有提交边界；初始化的错误要连同已创建的项目身份返回。
      const projectId = create(input);
      if (!template) return { projectId };
      try {
        const entry = available().find(entry => entry.pluginId === template.pluginId && entry.template.id === template.id);
        if (!entry) return { projectId, initialization: { status: 'unavailable' } };
        await entry.template.initialize(projectId, template.id);
        return { projectId, initialization: { status: 'completed' } };
      } catch (error) {
        return { projectId, initialization: { status: 'failed', reason: error instanceof Error ? error.message : String(error) } };
      }
    },
  };
}

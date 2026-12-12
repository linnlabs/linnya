import type { ProjectCreationRequest, ProjectTemplateMetadata } from '@app/schemas';

/** Host 列出的一条启用插件模板；字段与 `ProjectTemplateEntrySchema` 一一对应。 */
export type ProjectTemplateEntry = ProjectTemplateMetadata & { readonly pluginId: string };

/** 随创建请求交出去的模板标识（归属插件 + 插件内模板 ID）。 */
export type ProjectTemplateRef = NonNullable<ProjectCreationRequest['template']>;

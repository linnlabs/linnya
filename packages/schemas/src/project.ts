import { z } from 'zod';
import { NonEmptyStringSchema, TrimmedStringSchema } from './scalar-schemas';
import { UserFacingMessageSchema } from './user-facing-message';

/** 项目是数据工作区中的业务容器；这个 ID 不是目录路径或 Backend 实例身份。 */
export const ProjectSystemRoleSchema = z.literal('default');
export type ProjectSystemRole = z.infer<typeof ProjectSystemRoleSchema>;

/** Desktop 与 Backend 共用的项目记录；数据库位置不属于项目合同。 */
export const ProjectRecordSchema = z
  .object({
    id: NonEmptyStringSchema,
    name: z.string(),
    description: z.string().nullable(),
    icon: z.string().nullable(),
    system_role: ProjectSystemRoleSchema.nullable(),
    created_at: z.number().int(),
    updated_at: z.number().int(),
    deleted_at: z.number().int().nullable(),
    can_delete: z.boolean(),
  })
  .strict();

export type ProjectRecord = z.infer<typeof ProjectRecordSchema>;

/** 关联选择器只需要项目摘要，不获得生命周期字段或写权限。 */
export const ProjectSummarySchema = ProjectRecordSchema.pick({ id: true, name: true }).extend({
  description: ProjectRecordSchema.shape.description.unwrap().optional(),
  icon: ProjectRecordSchema.shape.icon.unwrap().optional(),
});
export type ProjectSummary = z.infer<typeof ProjectSummarySchema>;

export const ProjectCreateInputSchema = z
  .object({
    name: TrimmedStringSchema,
    description: z.string().optional(),
  })
  .strict();

const templateKey = NonEmptyStringSchema.refine(value => value.trim() === value);
export const ProjectTemplateRefSchema = z.object({ pluginId: templateKey, id: templateKey }).strict();
export const ProjectTemplateMetadataSchema = z.object({
  id: templateKey, nameKey: templateKey, descriptionKey: templateKey, icon: NonEmptyStringSchema.optional(),
}).strict();
export type ProjectTemplateMetadata = z.infer<typeof ProjectTemplateMetadataSchema>;
export const ProjectTemplateEntrySchema = ProjectTemplateMetadataSchema.extend({ pluginId: templateKey });
/**
 * 项目的本地文件夹只出现在桌面界面的请求里。它决定 Agent 在标准权限下能写哪里，
 * 所以不加进 ProjectRecord 和命令行共用的 ProjectCreateInput / ProjectUpdateInput。
 */
const LocalFolderPathSchema = NonEmptyStringSchema;
export const ProjectCreationRequestSchema = ProjectCreateInputSchema.extend({
  template: ProjectTemplateRefSchema.optional(),
  localFolder: LocalFolderPathSchema.optional(),
});
export type ProjectCreationRequest = z.infer<typeof ProjectCreationRequestSchema>;

export const ProjectUpdateInputSchema = z
  .object({
    name: TrimmedStringSchema.optional(),
    description: z.string().optional(),
  })
  .strict()
  .refine(input => input.name !== undefined || input.description !== undefined, {
    message: 'Project update requires a name or description',
  });

export type ProjectCreateInput = z.infer<typeof ProjectCreateInputSchema>;
export type ProjectUpdateInput = z.infer<typeof ProjectUpdateInputSchema>;

export const ProjectIdentityInputSchema = z
  .object({ projectId: TrimmedStringSchema })
  .strict();
export const ProjectUpdateRequestSchema = z
  .object({
    projectId: TrimmedStringSchema,
    name: TrimmedStringSchema.optional(),
    description: z.string().optional(),
    /** 不传表示不改，null 表示不再使用文件夹。 */
    localFolder: LocalFolderPathSchema.nullable().optional(),
  })
  .strict();
export type ProjectUpdateRequest = z.infer<typeof ProjectUpdateRequestSchema>;

export const ProjectLocalFolderCheckInputSchema = z.object({ path: LocalFolderPathSchema }).strict();
export const ProjectLocalFolderSchema = z
  .object({ path: LocalFolderPathSchema, displayPath: NonEmptyStringSchema, available: z.boolean() })
  .strict();
export type ProjectLocalFolderView = z.infer<typeof ProjectLocalFolderSchema>;

const ProjectOperationFailureSchema = z
  .object({
    success: z.literal(false),
    error: z.string(),
    userMessage: UserFacingMessageSchema.optional(),
  })
  .strict();

const initialization = z.discriminatedUnion('status', [
  z.object({ status: z.literal('completed') }).strict(),
  z.object({ status: z.literal('unavailable') }).strict(),
  z.object({ status: z.literal('failed'), reason: z.string() }).strict(),
]);
export const ProjectCreationResultSchema = ProjectIdentityInputSchema.extend({ initialization: initialization.optional() });
export type ProjectCreationResult = z.infer<typeof ProjectCreationResultSchema>;
export const ProjectTemplateListResponseSchema = z.union([
  z.object({ success: z.literal(true), data: z.array(ProjectTemplateEntrySchema) }).strict(),
  ProjectOperationFailureSchema,
]);
export const ProjectCreatedResponseSchema = z.union([
  z.object({ success: z.literal(true), data: ProjectCreationResultSchema }).strict(),
  ProjectOperationFailureSchema,
]);
export const ProjectListResponseSchema = z.union([
  z
    .object({
      success: z.literal(true),
      data: z.object({ projects: z.array(ProjectRecordSchema) }).strict(),
    })
    .strict(),
  ProjectOperationFailureSchema,
]);
/** 读取时没有登记文件夹返回 null；核对用户选的文件夹时总有值，不能用则返回失败和原因。 */
export const ProjectLocalFolderResponseSchema = z.union([
  z.object({ success: z.literal(true), data: ProjectLocalFolderSchema.nullable() }).strict(),
  ProjectOperationFailureSchema,
]);
export const ProjectMutationResponseSchema = z.union([
  z.object({ success: z.literal(true) }).strict(),
  ProjectOperationFailureSchema,
]);

import { z } from 'zod';
import { PositiveIntegerSchema, TrimmedStringSchema } from './scalar-schemas';
import { ProjectCreatedEventSchema, ProjectUpdatedEventSchema, ProjectDeletedEventSchema } from './project-mutation-events';

export const WORKSPACE_MUTATION_CHANNEL = 'workspace:mutation';

export const WorkspaceMutationSourceSchema = z.enum([
  'tool',
  'user',
  'import',
  'subrun',
  'system',
]);

export const WorkspaceDocumentMutationKindSchema = z.enum([
  'version',
  'pending',
  'incremental',
]);

const WorkspaceMutationBaseSchema = z.object({
  mutationId: TrimmedStringSchema,
  source: WorkspaceMutationSourceSchema.optional(),
});

const WorkspaceNodeIdentitySchema = z.object({
  projectId: TrimmedStringSchema.nullable(),
  nodeId: TrimmedStringSchema,
});

export const WorkspaceNodeCreatedEventSchema = WorkspaceMutationBaseSchema
  .merge(WorkspaceNodeIdentitySchema)
  .extend({
    type: z.literal('workspace.node.created'),
    nodeType: TrimmedStringSchema,
    parentId: TrimmedStringSchema.nullable(),
    name: TrimmedStringSchema,
  });

export const WorkspaceNodeRenamedEventSchema = WorkspaceMutationBaseSchema
  .merge(WorkspaceNodeIdentitySchema)
  .extend({
    type: z.literal('workspace.node.renamed'),
    nodeType: TrimmedStringSchema,
    parentId: TrimmedStringSchema.nullable(),
    name: TrimmedStringSchema,
    oldName: TrimmedStringSchema,
  });

export const WorkspaceNodeMovedEventSchema = WorkspaceMutationBaseSchema
  .merge(WorkspaceNodeIdentitySchema)
  .extend({
    type: z.literal('workspace.node.moved'),
    nodeType: TrimmedStringSchema,
    parentId: TrimmedStringSchema.nullable(),
    oldParentId: TrimmedStringSchema.nullable(),
    name: TrimmedStringSchema,
  });

export const WorkspaceNodeTransferredEventSchema = WorkspaceMutationBaseSchema.extend({
  type: z.literal('workspace.node.transferred'),
  nodeId: TrimmedStringSchema,
  nodeType: TrimmedStringSchema,
  name: TrimmedStringSchema,
  sourceProjectId: TrimmedStringSchema,
  sourceParentId: TrimmedStringSchema.nullable(),
  targetProjectId: TrimmedStringSchema,
  targetParentId: z.null(),
  movedNodeIds: z.array(TrimmedStringSchema).min(1),
});

export const WorkspaceNodeDeletedEventSchema = WorkspaceMutationBaseSchema
  .merge(WorkspaceNodeIdentitySchema)
  .extend({
    type: z.literal('workspace.node.deleted'),
    nodeType: TrimmedStringSchema,
    parentId: TrimmedStringSchema.nullable(),
    name: TrimmedStringSchema,
    deletedNodeIds: z.array(TrimmedStringSchema).min(1),
  });

export const WorkspaceDocumentUpdatedEventSchema = WorkspaceMutationBaseSchema.extend({
  type: z.literal('workspace.document.updated'),
  projectId: TrimmedStringSchema.nullable(),
  documentId: TrimmedStringSchema,
  nodeType: TrimmedStringSchema,
  versionNumber: PositiveIntegerSchema.optional(),
  mutationKind: WorkspaceDocumentMutationKindSchema,
});

/** 共用评论表里这份文档的评论变了。内容没有变：只有显示评论的地方要重读，别处不处理。 */
export const WorkspaceCommentsUpdatedEventSchema = WorkspaceMutationBaseSchema.extend({
  type: z.literal('workspace.comments.updated'),
  projectId: z.string().trim().min(1).nullable(),
  documentId: z.string().trim().min(1),
  nodeType: z.string().trim().min(1),
});

export const WorkspaceMutationEventSchema = z.discriminatedUnion('type', [
  // 复用现有 app-level 传输；Project 事件合同仍由自己的业务定义拥有。
  ProjectCreatedEventSchema,
  ProjectUpdatedEventSchema,
  ProjectDeletedEventSchema,
  WorkspaceNodeCreatedEventSchema,
  WorkspaceNodeRenamedEventSchema,
  WorkspaceNodeMovedEventSchema,
  WorkspaceNodeTransferredEventSchema,
  WorkspaceNodeDeletedEventSchema,
  WorkspaceDocumentUpdatedEventSchema,
  WorkspaceCommentsUpdatedEventSchema,
]);

export type WorkspaceMutationSource = z.infer<typeof WorkspaceMutationSourceSchema>;
export type WorkspaceDocumentMutationKind = z.infer<typeof WorkspaceDocumentMutationKindSchema>;
export type WorkspaceNodeCreatedEvent = z.infer<typeof WorkspaceNodeCreatedEventSchema>;
export type WorkspaceNodeRenamedEvent = z.infer<typeof WorkspaceNodeRenamedEventSchema>;
export type WorkspaceNodeMovedEvent = z.infer<typeof WorkspaceNodeMovedEventSchema>;
export type WorkspaceNodeTransferredEvent = z.infer<typeof WorkspaceNodeTransferredEventSchema>;
export type WorkspaceNodeDeletedEvent = z.infer<typeof WorkspaceNodeDeletedEventSchema>;
export type WorkspaceDocumentUpdatedEvent = z.infer<typeof WorkspaceDocumentUpdatedEventSchema>;
export type WorkspaceCommentsUpdatedEvent = z.infer<typeof WorkspaceCommentsUpdatedEventSchema>;
export type WorkspaceMutationEvent = z.infer<typeof WorkspaceMutationEventSchema>;

export function parseWorkspaceMutationEvent(value: unknown): WorkspaceMutationEvent {
  return WorkspaceMutationEventSchema.parse(value);
}

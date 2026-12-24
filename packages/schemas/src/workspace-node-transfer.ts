import { z } from 'zod';
import { TrimmedStringSchema } from './scalar-schemas';

export const WorkspaceNodeTransferRequestSchema = z.object({
  nodeId: TrimmedStringSchema,
  targetProjectId: TrimmedStringSchema,
});

export const WorkspaceNodeTransferResultSchema = z.object({
  nodeId: TrimmedStringSchema,
  nodeType: TrimmedStringSchema,
  nodeName: TrimmedStringSchema,
  sourceProjectId: TrimmedStringSchema,
  sourceParentId: TrimmedStringSchema.nullable(),
  targetProjectId: TrimmedStringSchema,
  targetParentId: z.null(),
  movedNodeIds: z.array(TrimmedStringSchema).min(1),
});

export type WorkspaceNodeTransferRequest = z.infer<typeof WorkspaceNodeTransferRequestSchema>;
export type WorkspaceNodeTransferResult = z.infer<typeof WorkspaceNodeTransferResultSchema>;

import { z } from 'zod';
import { NonEmptyStringSchema, NonNegativeIntegerSchema, TrimmedStringSchema } from './scalar-schemas';

export const PROJECT_TRASH_CHANNEL = 'workspace:project-trash';
const id = NonEmptyStringSchema;
const kind = z.enum(['document', 'record']);
const item = z.object({ kind, id }).strict();
const cursor = item.extend({ deletedAt: z.number().int(), projectId: id, filter: kind.nullable() });
export const ProjectTrashActorSchema = z
  .object({
    kind: z.enum(['user', 'run', 'subrun', 'plugin', 'external', 'automation', 'unknown']),
    agentId: id.nullable(),
    rootAgentId: id.nullable(),
    pluginId: id.nullable(),
  })
  .strict();
const entry = item.extend({
  deletedAt: z.number().int(),
  deletedBy: ProjectTrashActorSchema,
  name: z.string().nullable(),
  parentId: id.nullable(),
  isFolder: z.boolean(),
});
const decision = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('cancel') }).strict(),
  z.object({ kind: z.literal('rename'), names: z.record(id, TrimmedStringSchema) }).strict(),
]);
const version = z.string().regex(/^[a-f0-9]{64}$/);
const counts = z.object({
  documents: NonNegativeIntegerSchema,
  records: NonNegativeIntegerSchema,
});
export const ProjectTrashRequestSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('purge'), projectId: id, item }).strict(),
  z.object({ action: z.literal('preview_clear'), projectId: id }).strict(),
  z.object({ action: z.literal('confirm_clear'), projectId: id, version }).strict(),
  z
    .object({
      action: z.literal('list'),
      projectId: id,
      filter: kind.optional(),
      cursor: cursor.optional(),
      limit: z.number().int().min(1).max(200),
    })
    .strict(),
  z
    .object({ action: z.literal('restore'), projectId: id, item, decision: decision.optional() })
    .strict(),
]);
export const ProjectTrashResultSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('preview'), version, counts }),
  z.object({ kind: z.literal('purge_pending'), version, counts }),
  z.object({ kind: z.literal('purged'), counts }),
  z.object({ kind: z.literal('stale_preview') }),
  z.object({ kind: z.literal('purge_blocked') }),
  z.object({ kind: z.literal('page'), items: z.array(entry), next: cursor.nullable() }),
  z.object({ kind: z.literal('restored'), ancestorIds: z.array(id), descendantIds: z.array(id) }),
  z.object({
    kind: z.literal('name_conflict'),
    nodeId: id,
    existingId: id,
    name: z.string(),
    parentId: id.nullable(),
  }),
  z.object({ kind: z.literal('unique_conflict'), id, fieldId: id, conflictId: id, message: z.string() }),
  z.object({ kind: z.literal('restore_document_first'), documentId: id }),
  z.object({ kind: z.literal('cancelled') }),
  z.object({ kind: z.literal('not_found') }),
  z.object({ kind: z.literal('invalid_cursor') }),
  z.object({ kind: z.literal('parent_unavailable') }),
]);
export type ProjectTrashRequest = z.infer<typeof ProjectTrashRequestSchema>;
export type ProjectTrashResult = z.infer<typeof ProjectTrashResultSchema>;
export type ProjectTrashEntry = z.infer<typeof entry>;
export type ProjectTrashActor = z.infer<typeof ProjectTrashActorSchema>;
export type ProjectTrashList = Extract<ProjectTrashRequest, { action: 'list' }>;
export type ProjectTrashRestore = Extract<ProjectTrashRequest, { action: 'restore' }>;

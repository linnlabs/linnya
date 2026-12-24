import { z } from 'zod';
import { NonNegativeIntegerSchema, PositiveIntegerSchema, TrimmedStringSchema } from '../scalar-schemas';

/** 旧版 resource_list 参数，只允许 Renderer 回放已落盘事件。 */
export const HistoricalResourceListArgsSchema = z.object({
  source: z.enum(['knowledge_base', 'shared_memory']),
  parent_id: TrimmedStringSchema.optional(),
  mode: z.enum(['children', 'recent']).optional(),
  limit: PositiveIntegerSchema.optional(),
  offset: NonNegativeIntegerSchema.optional(),
}).strict();
export type HistoricalResourceListArgs = z.infer<typeof HistoricalResourceListArgsSchema>;

export const ListKnowledgeBaseArgsSchema = z.object({
  kb_id: TrimmedStringSchema.optional(),
}).strict();

export const KnowledgeBaseListSummarySchema = z.object({
  id: TrimmedStringSchema,
  name: TrimmedStringSchema,
  description: z.string().nullable().optional(),
  tags: z.array(z.string()).optional(),
}).strict();

export const KnowledgeBaseListDocumentSchema = z.object({
  id: TrimmedStringSchema,
  title: TrimmedStringSchema,
  kb_id: TrimmedStringSchema,
  kb_name: TrimmedStringSchema.optional(),
}).strict();

const KnowledgeBaseListDataShape = {
  project_id: TrimmedStringSchema,
  knowledge_bases: z.array(KnowledgeBaseListSummarySchema),
  documents: z.array(KnowledgeBaseListDocumentSchema),
  requested_kb_id: TrimmedStringSchema.optional(),
};

export const ListKnowledgeBaseResultSchema = z.object({
  data: z.object(KnowledgeBaseListDataShape).strict(),
  observation: TrimmedStringSchema,
}).strict();

/** 旧版 Resource Knowledge 列表结果，只允许 Renderer 回放已落盘事件。 */
export const HistoricalResourceKnowledgeBaseListResultSchema = z.object({
  data: z.object({
    source: z.literal('knowledge_base'),
    ...KnowledgeBaseListDataShape,
    total_count: NonNegativeIntegerSchema,
    has_more: z.boolean(),
    offset: NonNegativeIntegerSchema,
  }).strict(),
  observation: TrimmedStringSchema,
}).strict();

export type KnowledgeBaseListDocument = z.infer<typeof KnowledgeBaseListDocumentSchema>;
export type ListKnowledgeBaseResult = z.infer<typeof ListKnowledgeBaseResultSchema>;

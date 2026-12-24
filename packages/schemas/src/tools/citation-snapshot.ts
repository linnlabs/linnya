import { z } from 'zod';
import { NonBlankStringSchema, NonNegativeIntegerSchema, PositiveIntegerSchema } from '../scalar-schemas';
import {
  HistoricalKnowledgeSearchResultSchema,
  KnowledgeSearchCitationSchema,
} from './knowledge-search';

export const CitationSnapshotBundleIdSchema = z.string().regex(/^[a-f0-9]{16}$/i);

export const CitationSnapshotBundleRecordV1Schema = z
  .object({
    version: z.literal(1),
    kind: z.literal('citation_snapshot'),
    created_at_ms: NonNegativeIntegerSchema,
    conversation_id: NonBlankStringSchema.optional(),
    turn_id: NonBlankStringSchema.optional(),
    tool_call_id: NonBlankStringSchema.optional(),
    tool_name: z.literal('search_knowledge_base'),
    query: NonBlankStringSchema,
    args: z
      .object({
        doc_id: NonBlankStringSchema.optional(),
        top_k: PositiveIntegerSchema.optional(),
        deep_search: z.boolean().optional(),
      })
      .strict()
      .optional(),
    citations: z.array(KnowledgeSearchCitationSchema),
    result: HistoricalKnowledgeSearchResultSchema,
  })
  .strict()
  .superRefine((record, context) => {
    if (record.query !== record.result.data.query) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['result', 'data', 'query'],
        message: 'snapshot result query must match record query',
      });
    }
  });

export type CitationSnapshotBundleRecordV1 = z.infer<typeof CitationSnapshotBundleRecordV1Schema>;

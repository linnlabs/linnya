import { z } from 'zod';
import { NonBlankStringSchema, NonNegativeIntegerSchema } from '../scalar-schemas';
import { CitationRefSchema } from '../citation';

const EvidenceBundleIdSchema = z.string().regex(/^[a-f0-9]{16}$/i);

const HistoricalSelectedBlockSchema = z
  .object({
    doc_id: NonBlankStringSchema,
    block_id: NonBlankStringSchema,
  })
  .strict();

/** 仅用于 Renderer 严格回放已持久化的 assemble_evidence 事件。 */
export const HistoricalAssembleEvidenceArgsSchema = z
  .object({
    query: NonBlankStringSchema,
    selected_refs: z.array(NonBlankStringSchema).optional(),
    selected_blocks: z.array(HistoricalSelectedBlockSchema).optional(),
  })
  .strict();

export const HistoricalAssembleEvidenceResultDataSchema = z
  .object({
    version: z.literal(1),
    query: NonBlankStringSchema,
    kept: z.array(
      z
        .object({
          doc_id: NonBlankStringSchema,
          block_id: NonBlankStringSchema,
          ref_id: CitationRefSchema,
        })
        .strict()
    ),
    stats: z
      .object({
        total_input: NonNegativeIntegerSchema,
        kept_count: NonNegativeIntegerSchema,
        dropped_count: NonNegativeIntegerSchema,
      })
      .strict(),
    evidence_store: z
      .object({
        bundle_id: EvidenceBundleIdSchema,
      })
      .strict(),
  })
  .strict()
  .superRefine((data, context) => {
    if (data.kept.length !== data.stats.kept_count) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['stats', 'kept_count'],
        message: 'kept_count must match kept.length',
      });
    }
    if (data.stats.total_input !== data.stats.kept_count + data.stats.dropped_count) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['stats', 'total_input'],
        message: 'total_input must match kept and dropped counts',
      });
    }
  });

export const HistoricalAssembleEvidenceToolOutputSchema = z
  .object({
    data: HistoricalAssembleEvidenceResultDataSchema,
    observation: NonBlankStringSchema,
  })
  .strict();

export type HistoricalAssembleEvidenceArgs = z.infer<typeof HistoricalAssembleEvidenceArgsSchema>;
export type HistoricalAssembleEvidenceResultData = z.infer<
  typeof HistoricalAssembleEvidenceResultDataSchema
>;

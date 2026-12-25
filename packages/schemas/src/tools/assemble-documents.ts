import { z } from 'zod';
import { NonBlankStringSchema, NonNegativeIntegerSchema } from '../scalar-schemas';

export const AssembleDocumentsArgsSchema = z
  .object({
    query: NonBlankStringSchema,
    selected_blocks: z.array(
      z
        .object({
          doc_id: NonBlankStringSchema,
          block_id: NonBlankStringSchema,
        })
        .strict()
    ),
    summary: NonBlankStringSchema.optional(),
  })
  .strict();

export const AssembleDocumentsKeptItemSchema = z
  .object({
    doc_id: NonBlankStringSchema,
    block_id: NonBlankStringSchema,
    snippet: z.string(),
    doc_name: NonBlankStringSchema,
  })
  .strict();

export const AssembleDocumentsDroppedItemSchema = z
  .object({
    doc_id: NonBlankStringSchema,
    block_id: NonBlankStringSchema,
  })
  .strict();

export const AssembleDocumentsResultDataSchema = z
  .object({
    query: NonBlankStringSchema,
    summary: NonBlankStringSchema.optional(),
    kept: z.array(AssembleDocumentsKeptItemSchema),
    dropped: z.array(AssembleDocumentsDroppedItemSchema),
    stats: z
      .object({
        total_input: NonNegativeIntegerSchema,
        kept_count: NonNegativeIntegerSchema,
        dropped_count: NonNegativeIntegerSchema,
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
    if (data.dropped.length !== data.stats.dropped_count) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['stats', 'dropped_count'],
        message: 'dropped_count must match dropped.length',
      });
    }
    if (data.stats.total_input !== data.kept.length + data.dropped.length) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['stats', 'total_input'],
        message: 'total_input must match kept and dropped counts',
      });
    }
  });

export const AssembleDocumentsToolOutputSchema = z
  .object({
    data: AssembleDocumentsResultDataSchema,
    observation: NonBlankStringSchema,
    control: z
      .object({
        terminateRun: z.literal(true),
        reason: NonBlankStringSchema,
      })
      .strict(),
  })
  .strict();

export type AssembleDocumentsArgs = z.infer<typeof AssembleDocumentsArgsSchema>;
export type AssembleDocumentsResultData = z.infer<typeof AssembleDocumentsResultDataSchema>;
export type AssembleDocumentsKeptItem = z.infer<typeof AssembleDocumentsKeptItemSchema>;
export type AssembleDocumentsDroppedItem = z.infer<typeof AssembleDocumentsDroppedItemSchema>;

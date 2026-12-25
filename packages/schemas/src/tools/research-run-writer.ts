import { z } from 'zod';
import { NonBlankStringSchema, NonNegativeIntegerSchema, PositiveIntegerSchema } from '../scalar-schemas';
import { KnowledgeSearchCitationSchema } from './knowledge-search';
import { WebSearchCitationSchema } from './web-search';

const ResearchWriterCitationSchema = z.union([
  KnowledgeSearchCitationSchema,
  WebSearchCitationSchema,
]);

/** 只接纳已经持久化的 Workspace-era Writer 事件，不参与 live 输出。 */
const HistoricalWorkspaceResearchRunWriterDataSchema = z.object({
  description: NonBlankStringSchema,
  prompt_key: NonBlankStringSchema,
  subrun_ids: z.array(NonBlankStringSchema).min(1),
  inherit_turns: NonNegativeIntegerSchema,
  max_steps: PositiveIntegerSchema,
  success: z.boolean(),
  cancelled: z.literal(true).optional(),
  final_answer: z.string(),
  artifacts: z.array(NonBlankStringSchema),
  document_refs_by_name: z.record(z.string(), NonBlankStringSchema),
  evidence_snapshot_generated: z.boolean(),
  evidence_snapshot_ref: NonBlankStringSchema.optional(),
  evidence_snapshot_ref_count: NonNegativeIntegerSchema,
  citations: z.object({
    citations: z.array(ResearchWriterCitationSchema),
  }).strict().optional(),
  error: NonBlankStringSchema.optional(),
}).strict().superRefine((data, context) => {
    const hasSnapshotRef = data.evidence_snapshot_ref !== undefined;
    if (data.evidence_snapshot_generated !== hasSnapshotRef) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['evidence_snapshot_ref'],
        message: 'evidence snapshot ref presence must match evidence_snapshot_generated',
      });
    }
    if (data.evidence_snapshot_generated !== (data.evidence_snapshot_ref_count > 0)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['evidence_snapshot_ref_count'],
        message: 'evidence snapshot count must match evidence_snapshot_generated',
      });
    }
    if ((data.citations?.citations.length ?? 0) !== data.evidence_snapshot_ref_count) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['citations'],
        message: 'writer citations must describe every evidence snapshot ref',
      });
    }
  });

/** 只用于接纳已经持久化的旧 SharedMemory writer 事件，不参与 live 输出。 */
export const HistoricalResearchRunWriterDataSchema = z.object({
  description: NonBlankStringSchema,
  prompt_key: NonBlankStringSchema,
  subrun_ids: z.array(NonBlankStringSchema).min(1),
  inherit_turns: NonNegativeIntegerSchema,
  max_steps: PositiveIntegerSchema,
  success: z.boolean(),
  cancelled: z.literal(true).optional(),
  final_answer: z.string(),
  uris: z.array(NonBlankStringSchema),
  doc_uris_by_name: z.record(z.string(), NonBlankStringSchema),
  evidence_snapshot_generated: z.boolean(),
  evidence_snapshot_uri: NonBlankStringSchema.optional(),
  evidence_snapshot_uri_count: NonNegativeIntegerSchema,
  citations: z.object({
    citations: z.array(ResearchWriterCitationSchema),
  }).strict().optional(),
  error: NonBlankStringSchema.optional(),
}).strict();

/**
 * Writer 的持久化/回放结果不包含执行期 control；引用和 UI 消费者只依赖这份稳定合同。
 */
const HistoricalWorkspaceResearchRunWriterReplayResultSchema = z.object({
  data: HistoricalWorkspaceResearchRunWriterDataSchema,
  observation: NonBlankStringSchema,
}).strict();

const HistoricalResearchRunWriterReplayResultSchema = z.object({
  data: HistoricalResearchRunWriterDataSchema,
  observation: NonBlankStringSchema,
}).strict();

export const ResearchRunWriterReplayResultSchema = z.union([
  HistoricalWorkspaceResearchRunWriterReplayResultSchema,
  HistoricalResearchRunWriterReplayResultSchema,
]);

export type ResearchRunWriterReplayResult = z.infer<typeof ResearchRunWriterReplayResultSchema>;

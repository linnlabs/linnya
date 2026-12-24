import { z } from 'zod';
import { NonNegativeIntegerSchema, TrimmedStringSchema } from '../scalar-schemas';

const OpaqueIdSchema = TrimmedStringSchema;
const DiagnosticCountsSchema = z.object({
  error: NonNegativeIntegerSchema,
  warning: NonNegativeIntegerSchema,
  info: NonNegativeIntegerSchema,
}).strict();

/** 安全审计不接纳诊断 code/message/target；只描述成功保存时已经可见的诊断数。 */
export const ConversationControlAuditWorkspaceDocumentsSchema = z.object({
  observations: NonNegativeIntegerSchema,
  observations_with_errors: NonNegativeIntegerSchema,
  observations_with_warnings: NonNegativeIntegerSchema,
  visible: DiagnosticCountsSchema,
  truncated_count: NonNegativeIntegerSchema,
  by_observation: z.array(z.object({
    run_id: OpaqueIdSchema,
    parent_run_id: OpaqueIdSchema.optional(),
    tool_call_id: OpaqueIdSchema,
    tool_name: z.enum(['write_file', 'edit_file']),
    emitted_at: z.number().finite().nonnegative(),
    visible: DiagnosticCountsSchema,
    truncated_count: NonNegativeIntegerSchema,
  }).strict()),
}).strict();

import { z } from 'zod';
import { NonNegativeIntegerSchema, PositiveIntegerSchema, TrimmedStringSchema } from '../scalar-schemas';

export const SkillActionSchema = z.enum(['activate', 'read_resource', 'list_resources']);
export type SkillAction = z.infer<typeof SkillActionSchema>;

export const SkillArgsSchema = z.object({
  action: SkillActionSchema,
  skill_name: TrimmedStringSchema,
  resource_path: TrimmedStringSchema.optional(),
  offset: z.number().int().optional(),
  limit: z.number().int().optional(),
}).strict().superRefine((args, context) => {
  if (args.action === 'read_resource' && !args.resource_path) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['resource_path'],
      message: 'resource_path is required for read_resource',
    });
  }
});

export const SkillActivateResultSchema = z.object({
  data: z.object({
    skill_name: TrimmedStringSchema,
    source: z.enum(['builtin', 'plugin', 'user']),
    activated: z.literal(true),
    resource_count: NonNegativeIntegerSchema,
  }).strict(),
  observation: TrimmedStringSchema,
}).strict();

export const SkillReadResourceResultSchema = z.object({
  data: z.object({
    skill_name: TrimmedStringSchema,
    resource_path: TrimmedStringSchema,
    total_lines: PositiveIntegerSchema,
    start_line: PositiveIntegerSchema,
    end_line: NonNegativeIntegerSchema,
    is_truncated: z.boolean(),
  }).strict(),
  observation: TrimmedStringSchema,
}).strict();

export const SkillListResourcesResultSchema = z.object({
  data: z.object({
    skill_name: TrimmedStringSchema,
    resources: z.array(TrimmedStringSchema),
  }).strict(),
  observation: TrimmedStringSchema,
}).strict();

export const SkillResultSchema = z.union([
  SkillActivateResultSchema,
  SkillReadResourceResultSchema,
  SkillListResourcesResultSchema,
]);

export const SkillResourceUriSchema = z.string()
  .regex(/^skill:\/\/skills\/[^/]+\/.+$/);

/** 历史 resource_read(skill://...) 结果；仅供 Renderer replay admission。 */
export const HistoricalSkillResourceReadResultSchema = z.object({
  data: z.object({
    skill_name: TrimmedStringSchema,
    resource_path: TrimmedStringSchema,
    uri: SkillResourceUriSchema,
    total_lines: PositiveIntegerSchema,
    start_line: PositiveIntegerSchema,
    end_line: NonNegativeIntegerSchema,
    next_offset: PositiveIntegerSchema.nullable(),
    is_truncated: z.boolean(),
    content: z.string(),
  }).strict(),
  observation: TrimmedStringSchema,
  observationPreviewMeta: z.object({
    document_name: TrimmedStringSchema,
  }).strict(),
}).strict();

export type SkillResult = z.infer<typeof SkillResultSchema>;
export type HistoricalSkillResourceReadResult = z.infer<typeof HistoricalSkillResourceReadResultSchema>;

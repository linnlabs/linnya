import { z } from 'zod';
import { NonEmptyStringSchema, NonNegativeIntegerSchema, TrimmedStringSchema } from '../scalar-schemas';

export const WriteToTableArgsSchema = z.object({
  content: NonEmptyStringSchema,
  mode: z.enum(['replace', 'append']).default('append'),
  row: NonNegativeIntegerSchema.optional(),
  col: NonNegativeIntegerSchema.optional(),
}).strict();
export type WriteToTableArgs = z.infer<typeof WriteToTableArgsSchema>;

export const WriteToTableDataSchema = z.object({
  action: z.literal('write_to_table'),
  content: NonEmptyStringSchema,
  mode: z.enum(['replace', 'append']),
  row: NonNegativeIntegerSchema.optional(),
  col: NonNegativeIntegerSchema.optional(),
  timestamp: NonNegativeIntegerSchema,
}).strict();

const WriteToTableControlSchema = z.object({
  terminateRun: z.literal(true),
  finalAnswer: NonEmptyStringSchema,
  reason: NonEmptyStringSchema.optional(),
}).strict();

export const WriteToTableOutputSchema = z.object({
  data: WriteToTableDataSchema,
  observation: TrimmedStringSchema,
  control: WriteToTableControlSchema,
}).strict().superRefine((value, context) => {
  if (value.control.finalAnswer !== value.data.content) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['control', 'finalAnswer'],
      message: 'write_to_table finalAnswer must equal content',
    });
  }
});

/** ToolNode 消费 control 后持久化的稳定结果合同。 */
export const WriteToTableReplayResultSchema = z.object({
  data: WriteToTableDataSchema,
  observation: TrimmedStringSchema,
}).strict();

export type WriteToTableData = z.infer<typeof WriteToTableDataSchema>;
export type WriteToTableOutput = WriteToTableData & {
  readonly control: z.infer<typeof WriteToTableControlSchema>;
};
export type WriteToTableReplayResult = z.infer<typeof WriteToTableReplayResultSchema>;

/** 读取工具 wire output；实时 SSE 中该值是 JSON 字符串，测试与持久化投影也可直接给对象。 */
export function readWriteToTableOutput(value: unknown): WriteToTableOutput | null {
  let candidate = value;
  if (typeof value === 'string') {
    try {
      candidate = JSON.parse(value) as unknown;
    } catch {
      return null;
    }
  }

  const result = WriteToTableOutputSchema.safeParse(candidate);
  return result.success
    ? { ...result.data.data, control: result.data.control }
    : null;
}

export function readWriteToTableReplayResult(value: unknown): WriteToTableReplayResult | null {
  const result = WriteToTableReplayResultSchema.safeParse(value);
  return result.success ? result.data : null;
}

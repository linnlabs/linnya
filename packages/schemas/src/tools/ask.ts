import { z } from 'zod';
import { PositiveIntegerSchema, TrimmedStringSchema } from '../scalar-schemas';

export const AskQuestionOptionSchema = z.object({
  id: TrimmedStringSchema,
  label: TrimmedStringSchema,
  description: z.string().optional(),
}).strict();
export type AskQuestionOption = z.infer<typeof AskQuestionOptionSchema>;

export const AskQuestionSchema = z.object({
  id: TrimmedStringSchema,
  type: z.enum(['single', 'multi', 'text']),
  question: TrimmedStringSchema,
  options: z.array(AskQuestionOptionSchema).max(7).optional(),
  allowOther: z.boolean().optional(),
  required: z.boolean().optional(),
  maxSelect: PositiveIntegerSchema.optional(),
  defaultValue: z.union([z.string(), z.array(z.string())]).optional(),
}).strict().superRefine((question, context) => {
  const options = question.options ?? [];
  if ((question.type === 'single' || question.type === 'multi') && options.length === 0) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['options'],
      message: `${question.type} question requires at least one option`,
    });
  }

  const optionIds = new Set<string>();
  for (const [index, option] of options.entries()) {
    if (optionIds.has(option.id)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['options', index, 'id'],
        message: `Duplicate option id: ${option.id}`,
      });
    }
    optionIds.add(option.id);
  }

  if (question.maxSelect !== undefined) {
    if (question.type !== 'multi') {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['maxSelect'],
        message: 'maxSelect is only valid for multi questions',
      });
    } else if (question.maxSelect > options.length) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['maxSelect'],
        message: 'maxSelect cannot exceed the number of options',
      });
    }
  }

  if (question.defaultValue !== undefined) {
    const expectsArray = question.type === 'multi';
    if (expectsArray !== Array.isArray(question.defaultValue)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['defaultValue'],
        message: expectsArray
          ? 'multi question defaultValue must be an array'
          : `${question.type} question defaultValue must be a string`,
      });
    }
  }
});
export type AskQuestion = z.infer<typeof AskQuestionSchema>;

const AskCommonSchema = z.object({
  questions: z.array(AskQuestionSchema).min(1).max(10),
  title: z.string().optional(),
  description: z.string().optional(),
  submitLabel: z.string().optional(),
}).strict().superRefine((input, context) => {
  const questionIds = new Set<string>();
  for (const [index, question] of input.questions.entries()) {
    if (questionIds.has(question.id)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['questions', index, 'id'],
        message: `Duplicate question id: ${question.id}`,
      });
    }
    questionIds.add(question.id);
  }
});

/** ask 工具接收的正式参数合同。 */
export const AskInputSchema = AskCommonSchema;
export type AskInput = z.infer<typeof AskInputSchema>;

/** 流式调用只确定工具名、尚未形成完整 arguments 时的唯一占位合同。 */
export const AskPlaceholderArgsSchema = z.object({}).strict();

/** ask 成功结果中 `data` 的正式合同。 */
export const QuestionnaireDataSchema = z.object({
  questionnaireId: TrimmedStringSchema,
  title: z.string().optional(),
  description: z.string().optional(),
  allowSkip: z.boolean(),
  submitLabel: TrimmedStringSchema,
  skipLabel: z.string().optional(),
  questions: z.array(AskQuestionSchema).min(1).max(10),
}).strict().superRefine((data, context) => {
  const questionIds = new Set<string>();
  for (const [index, question] of data.questions.entries()) {
    if (questionIds.has(question.id)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['questions', index, 'id'],
        message: `Duplicate question id: ${question.id}`,
      });
    }
    questionIds.add(question.id);
  }
});
export type QuestionnaireData = z.infer<typeof QuestionnaireDataSchema>;

export const QuestionnaireAnswersSchema = z.object({
  answers: z.record(z.string(), z.string()),
  multiAnswers: z.record(z.string(), z.array(z.string())),
  textAnswers: z.record(z.string(), z.string()),
  otherAnswers: z.record(z.string(), z.string()),
}).strict();
export type QuestionnaireAnswers = z.infer<typeof QuestionnaireAnswersSchema>;

export const AskResultSchema = z.object({
  data: QuestionnaireDataSchema,
  observation: TrimmedStringSchema,
  control: z.object({
    requireUser: z.literal(true),
    questionnaireId: TrimmedStringSchema,
    resumeStrategy: z.literal('continue'),
  }).strict(),
}).strict().superRefine((result, context) => {
  if (result.data.questionnaireId !== result.control.questionnaireId) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['control', 'questionnaireId'],
      message: 'Questionnaire result and control identities must match',
    });
  }
});
export type AskResult = z.infer<typeof AskResultSchema>;

/** 对话和总览都把这段原文交给模型，题序、选择顺序、留空提示与末尾换行都要保留。 */
export function compileAnswersToText(questionnaire: QuestionnaireData, answers: QuestionnaireAnswers | null): string {
  if (answers === null) return `问卷(ID: ${questionnaire.questionnaireId}) - 用户选择跳过回答。请继续提供帮助。`;
  let t = `问卷(ID: ${questionnaire.questionnaireId}) 回答：\n\n`;
  questionnaire.questions.forEach((q, i) => {
    t += `${i + 1}) ${q.question}\n`;
    if (q.type === 'single') {
      const selectedId = answers.answers[q.id];
      if (selectedId === '__other__') {
        t += `   答案: 其他 - ${answers.otherAnswers[q.id] || '未填写'}\n\n`;
        return;
      }
      const option = q.options?.find(opt => opt.id === selectedId);
      t += `   答案: ${option?.label || '未选择'}\n\n`;
      return;
    }
    if (q.type === 'multi') {
      const selectedIds = answers.multiAnswers[q.id] || [];
      if (selectedIds.length === 0) {
        t += `   答案: 未选择\n\n`;
        return;
      }
      const labels = selectedIds.map(id => {
        if (id === '__other__') return `其他 - ${answers.otherAnswers[q.id] || '未填写'}`;
        const option = q.options?.find(opt => opt.id === id);
        return option?.label || id;
      });
      t += `   答案: ${labels.join(', ')}\n\n`;
      return;
    }
    if (q.type === 'text') {
      t += `   答案: ${answers.textAnswers[q.id] || '未填写'}\n\n`;
    }
  });
  return t;
}

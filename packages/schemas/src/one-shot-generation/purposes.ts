import * as z from 'zod';
import { NonEmptyStringSchema, TrimmedStringSchema } from '../scalar-schemas';
import { PromptKeys } from '../agent-config/index';

/**
 * 一次性 AI 调用的用途清单。
 *
 * 一次性调用是一问一答：不带工具、不读对话历史、不登记对话运行。需要工具、多轮或继续执行的任务是 Agent，
 * 登记在 agent-registry，不进这份清单。用途键沿用既有 PromptKeys 的字符串，用户已保存的模型选择因此继续有效。
 * 模型默认策略与思考档位策略仅用于 Renderer，归 model-configuration 拥有，不进共享合同包。
 */
export const ONE_SHOT_PURPOSES = [
  PromptKeys.AUTOCOMPLETE,
  PromptKeys.WRITING,
  PromptKeys.TRANSLATION,
  PromptKeys.AUDIO_SUMMARY,
  PromptKeys.CONVERSATION_TITLE,
] as const;

export type OneShotPurpose = (typeof ONE_SHOT_PURPOSES)[number];

/**
 * 各用途的输入只含数据，不含提示词：固定说明与标签拼装由 Host 的用途定义负责，调用方不能传系统提示词。
 * 写作的 instruction 是用户在输入条里写的要求，属于用户数据。
 */
export const ONE_SHOT_INPUT_SCHEMAS = {
  [PromptKeys.AUTOCOMPLETE]: z.strictObject({
    contextBefore: z.string(),
    contextAfter: z.string(),
    completionLengthHint: NonEmptyStringSchema,
    recentRejections: z.array(z.strictObject({
      suggestionText: z.string(),
      userContinuedWith: z.string().optional(),
    })).optional(),
    intent: z.strictObject({
      key: z.enum([
        'continue_paragraph',
        'list_next_item',
        'bridge_to_suffix_delimiter',
        'rewrite_after_large_delete',
        'structure_editing',
      ]),
      confidence: z.number(),
      constraints: z.array(z.string()).optional(),
    }).optional(),
    behaviorSummary: z.strictObject({
      totalEvents: z.number(),
      totalInsertedChars: z.number(),
      totalDeletedChars: z.number(),
      recentDeletedChars: z.number().optional(),
      hasLargeRecentDelete: z.boolean().optional(),
      typingSpeedCps: z.number().optional(),
    }).optional(),
  }),
  [PromptKeys.WRITING]: z.strictObject({
    instruction: TrimmedStringSchema,
    contextBefore: z.string(),
    contextAfter: z.string(),
  }),
  [PromptKeys.TRANSLATION]: z.strictObject({
    text: TrimmedStringSchema,
    targetLanguage: TrimmedStringSchema,
    /** 专有词表：原文 → 指定译法。 */
    glossary: z.record(z.string(), z.string()).optional(),
  }),
  [PromptKeys.AUDIO_SUMMARY]: z.strictObject({
    transcript: TrimmedStringSchema,
    userNotes: z.string().optional(),
  }),
  [PromptKeys.CONVERSATION_TITLE]: z.strictObject({
    userText: TrimmedStringSchema,
  }),
} as const satisfies Record<OneShotPurpose, z.ZodType>;

export type OneShotInput<P extends OneShotPurpose> = z.infer<(typeof ONE_SHOT_INPUT_SCHEMAS)[P]>;
